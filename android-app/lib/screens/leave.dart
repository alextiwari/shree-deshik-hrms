import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api.dart';
import '../core/branding.dart';
import '../core/format.dart';
import '../core/session.dart';
import '../ui/widgets.dart';

/// Leave balances, my requests, apply (full / half / multi-day / hourly / permission), emergency leave.
class LeaveScreen extends StatefulWidget {
  const LeaveScreen({super.key});
  @override
  State<LeaveScreen> createState() => _LeaveScreenState();
}

class _LeaveScreenState extends State<LeaveScreen> {
  Key k = UniqueKey();
  void refresh() => setState(() => k = UniqueKey());

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Leave & permissions'), actions: [
          if (Session.I.isManager) IconButton(tooltip: 'Approvals', icon: const Icon(Icons.how_to_reg), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ApprovalsScreen()))),
          IconButton(tooltip: 'Emergency leave', icon: const Icon(Icons.emergency), onPressed: () => emergencyLeave(context).then((_) => refresh())),
        ]),
        floatingActionButton: FloatingActionButton.extended(onPressed: () => applyLeave(context).then((_) => refresh()), icon: const Icon(Icons.add), label: const Text('Apply')),
        body: Loader<List<dynamic>>(
          key: k,
          load: () => Future.wait([Api.I.get('/leave/balances'), Api.I.get('/leave/requests', {'mine': 'true'})]),
          builder: (context, d, reload) {
            final bal = d[0] as List;
            final reqs = d[1] as List;
            return ListView(children: [
              SizedBox(
                height: 104,
                child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.all(8), children: [
                  for (final b in bal)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                          Text('${(b as Map)['available']}', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: Color(hexColor(b['color']) ?? 0xFFE06C37))),
                          Text('${b['name']}'),
                          Text('used ${b['used']} · pending ${b['pending']}', style: TextStyle(fontSize: 11, color: Branding.I.muted)),
                        ]),
                      ),
                    ),
                ]),
              ),
              const Section('My requests'),
              if (reqs.isEmpty) const Empty('No requests yet'),
              for (final r in reqs)
                Card(
                  child: ListTile(
                    title: Text('${(r as Map)['type_name']} · ${durationText(r)}'),
                    subtitle: Text('${fmtDate(r['start_date'])}${r['end_date'] != r['start_date'] ? ' → ${fmtDate(r['end_date'])}' : ''}\n${r['decided_by_name'] != null ? '${r['decided_by_name']}${r['decision_comment'] != null ? ': “${r['decision_comment']}”' : ''}' : r['reason'] ?? ''}'),
                    isThreeLine: true,
                    trailing: StatusChip(r['is_emergency'] == true && r['status'] == 'pending' ? 'emergency' : r['status'] as String, color: r['is_emergency'] == true && r['status'] == 'pending' ? Branding.I.danger : null),
                    onLongPress: ['pending', 'in_review'].contains(r['status'])
                        ? () async {
                            final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: const Text('Cancel this request?'), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('No')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Cancel request'))]));
                            if (ok == true && context.mounted) await run(context, () => Api.I.post('/leave/requests/${r['id']}/cancel', {'reason': 'Cancelled from the app'}), 'Cancelled');
                            reload();
                          }
                        : null,
                  ),
                ),
              const SizedBox(height: 90),
            ]);
          },
        ),
      );
}

Future<void> emergencyLeave(BuildContext context) async {
  final reason = TextEditingController();
  await sheet(
    context,
    Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Icon(Icons.emergency, color: Branding.I.danger), const SizedBox(width: 8), Text('Emergency leave – today', style: Theme.of(context).textTheme.titleLarge)]),
      const SizedBox(height: 8),
      const Text('Only today’s date is needed. Your manager and HR are alerted at once; anyone of them can approve. Add documents later.'),
      const SizedBox(height: 12),
      TextField(controller: reason, decoration: const InputDecoration(labelText: 'What happened? (optional)')),
      const SizedBox(height: 16),
      FilledButton(
        style: FilledButton.styleFrom(backgroundColor: Branding.I.danger),
        onPressed: () async {
          final ok = await run(context, () => Api.I.post('/leave/emergency', {'startDate': ymd(DateTime.now()), if (reason.text.isNotEmpty) 'reason': reason.text, 'submittedVia': 'android'}), 'Sent – your manager and HR have been alerted');
          if (ok && context.mounted) Navigator.pop(context);
        },
        child: const Text('Send now'),
      ),
    ]),
  );
}

Future<void> applyLeave(BuildContext context) async {
  final types = (await Api.I.get('/leave/types') as List).cast<Map>().where((t) => t['is_active'] == true).toList();
  if (!context.mounted) return;
  Map? type;
  var duration = 'full_day';
  var from = DateTime.now(), to = DateTime.now();
  var session = 'first_half';
  TimeOfDay start = const TimeOfDay(hour: 9, minute: 0), end = const TimeOfDay(hour: 11, minute: 0);
  final reason = TextEditingController();
  XFile? doc;
  String t2(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
  await sheet(
    context,
    StatefulBuilder(builder: (c, set) {
      final perm = type?['category'] == 'permission';
      final options = <String, String>{
        'full_day': 'One day', 'multi_day': 'Several days',
        if (type?['allow_half_day'] == true) 'half_day': 'Half day',
        if (type?['allow_hourly'] == true) 'custom_time': 'Some hours',
      };
      if (!options.containsKey(duration)) duration = 'full_day';
      Future<DateTime?> pickDate(DateTime init) => showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365)), initialDate: init);
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Apply leave / permission', style: Theme.of(c).textTheme.titleLarge),
        const SizedBox(height: 12),
        DropdownButtonFormField<Map>(
          value: type,
          decoration: const InputDecoration(labelText: 'Type'),
          items: [for (final t in types) DropdownMenuItem(value: t, child: Text('${t['name']}${t['category'] == 'permission' ? ' (permission)' : ''}${t['is_paid'] == false ? ' – unpaid' : ''}'))],
          onChanged: (v) => set(() => type = v),
        ),
        if (!perm) ...[
          const SizedBox(height: 8),
          Wrap(spacing: 6, children: [for (final e in options.entries) ChoiceChip(label: Text(e.value), selected: duration == e.key, onSelected: (_) => set(() => duration = e.key))]),
        ],
        ListTile(contentPadding: EdgeInsets.zero, title: Text('${duration == 'multi_day' ? 'From' : 'Date'}: ${fmtDate(ymd(from))}'), trailing: const Icon(Icons.calendar_today), onTap: () async {
          final d = await pickDate(from);
          if (d != null) set(() { from = d; if (to.isBefore(d)) to = d; });
        }),
        if (duration == 'multi_day' && !perm)
          ListTile(contentPadding: EdgeInsets.zero, title: Text('To: ${fmtDate(ymd(to))}'), trailing: const Icon(Icons.calendar_today), onTap: () async {
            final d = await pickDate(to);
            if (d != null) set(() => to = d);
          }),
        if (duration == 'half_day' && !perm)
          Wrap(spacing: 6, children: [ChoiceChip(label: const Text('First half'), selected: session == 'first_half', onSelected: (_) => set(() => session = 'first_half')), ChoiceChip(label: const Text('Second half'), selected: session == 'second_half', onSelected: (_) => set(() => session = 'second_half'))]),
        if (perm || duration == 'custom_time')
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: start); if (t != null) set(() => start = t); }, child: Text('From ${t2(start)}'))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: end); if (t != null) set(() => end = t); }, child: Text('To ${t2(end)}'))),
          ]),
        const SizedBox(height: 8),
        TextField(controller: reason, decoration: const InputDecoration(labelText: 'Reason')),
        TextButton.icon(
          onPressed: () async { final f = await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1600); if (f != null) set(() => doc = f); },
          icon: const Icon(Icons.photo_camera),
          label: Text(doc == null ? 'Attach document photo${type?['requires_document'] == true ? ' (required)' : ''}' : 'Document attached'),
        ),
        FilledButton(
          onPressed: type == null
              ? null
              : () async {
                  final fields = <String, String>{
                    'leaveTypeId': '${type!['id']}',
                    'durationType': perm ? 'custom_time' : duration,
                    'startDate': ymd(from),
                    'endDate': duration == 'multi_day' && !perm ? ymd(to) : ymd(from),
                    'reason': reason.text,
                    'submittedVia': 'android',
                    if (duration == 'half_day' && !perm) 'halfDaySession': session,
                    if (perm || duration == 'custom_time') 'startTime': t2(start),
                    if (perm || duration == 'custom_time') 'endTime': t2(end),
                  };
                  final ok = await run(c, () => Api.I.multipart('/leave/requests', fields, [if (doc != null) Upload('documents', doc!.path, 'image/jpeg')]), 'Submitted – your approver has been notified');
                  if (ok && c.mounted) Navigator.pop(c);
                },
          child: const Text('Submit'),
        ),
      ]);
    }),
  );
}

/// for managers / HR: requests waiting for my decision at the current stage
class ApprovalsScreen extends StatelessWidget {
  const ApprovalsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Waiting for my approval')),
        body: Loader<List<dynamic>>(
          load: () async => await Api.I.get('/leave/requests', {'awaitingMe': 'true'}) as List,
          builder: (context, list, reload) => ListView(children: [
            if (list.isEmpty) const Empty('Nothing waiting for you'),
            for (final r in list)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [Expanded(child: Text('${(r as Map)['employee_name']}', style: const TextStyle(fontWeight: FontWeight.w700))), if (r['is_emergency'] == true) StatusChip('emergency', color: Branding.I.danger)]),
                    Text('${r['type_name']} · ${durationText(r)} · ${fmtDate(r['start_date'])}${r['end_date'] != r['start_date'] ? ' → ${fmtDate(r['end_date'])}' : ''}'),
                    if (r['reason'] != null) Text('“${r['reason']}”', style: TextStyle(color: Branding.I.muted)),
                    const SizedBox(height: 8),
                    Row(children: [
                      Expanded(child: OutlinedButton(onPressed: () => _decide(context, r, false, reload), child: const Text('Reject'))),
                      const SizedBox(width: 8),
                      Expanded(child: FilledButton(onPressed: () => _decide(context, r, true, reload), child: const Text('Approve'))),
                    ]),
                  ]),
                ),
              ),
          ]),
        ),
      );

  Future<void> _decide(BuildContext context, Map r, bool approve, Future<void> Function() reload) async {
    final c = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(approve ? 'Approve' : 'Reject'),
        content: TextField(controller: c, decoration: InputDecoration(labelText: approve ? 'Comment (optional)' : 'Reason (required)')),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Back')), FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(approve ? 'Approve' : 'Reject'))],
      ),
    );
    if (go != true || !context.mounted) return;
    await run(context, () => Api.I.post('/leave/requests/${r['id']}/${approve ? 'approve' : 'reject'}', {if (c.text.isNotEmpty) 'comment': c.text}), approve ? 'Approved' : 'Rejected');
    await reload();
  }
}
