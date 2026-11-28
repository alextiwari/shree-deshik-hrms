import 'package:flutter/material.dart';

import '../core/api.dart';
import '../core/branding.dart';
import '../core/format.dart';
import '../ui/widgets.dart';

/// My attendance month – the same engine as payroll, so approved leave never shows as absent.
class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});
  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> {
  DateTime month = DateTime(DateTime.now().year, DateTime.now().month);
  Key k = UniqueKey();

  Color _color(String? s) {
    final b = Branding.I;
    return switch (s) {
      'present' || 'working' || 'holiday_duty' || 'wfh' => b.success,
      'late' || 'half_day' || 'short_hours' || 'missed_punch' || 'leave_pending' || 'correction_pending' => b.warning,
      'absent' || 'unpaid_leave' => b.danger,
      'leave' => Colors.blue,
      _ => b.muted,
    };
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('My attendance'), actions: [
          IconButton(icon: const Icon(Icons.chevron_left), onPressed: () => setState(() { month = DateTime(month.year, month.month - 1); k = UniqueKey(); })),
          Center(child: Text(ym(month))),
          IconButton(icon: const Icon(Icons.chevron_right), onPressed: () => setState(() { month = DateTime(month.year, month.month + 1); k = UniqueKey(); })),
        ]),
        floatingActionButton: FloatingActionButton.extended(onPressed: () => _correction(context), icon: const Icon(Icons.edit_calendar), label: const Text('Correction')),
        body: Loader<Map>(
          key: k,
          load: () async => Map<String, dynamic>.from(await Api.I.get('/attendance/me', {'month': ym(month)}) as Map),
          builder: (context, m, reload) {
            final days = (m['days'] as List).cast<Map>();
            final lead = DateTime(month.year, month.month, 1).weekday % 7; // Sunday = 0
            final rule = m['rule'] as Map?;
            return ListView(children: [
              if (rule != null) Padding(padding: const EdgeInsets.fromLTRB(16, 12, 16, 0), child: Text('Your rule: full day ${hm(rule['fullDayMin'] as num)}, half day ${hm(rule['halfDayMin'] as num)}', style: TextStyle(color: Branding.I.muted))),
              Padding(
                padding: const EdgeInsets.all(8),
                child: GridView.count(
                  crossAxisCount: 7,
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  childAspectRatio: 0.8,
                  children: [
                    for (final d in ['S', 'M', 'T', 'W', 'T', 'F', 'S']) Center(child: Text(d, style: TextStyle(color: Branding.I.muted, fontWeight: FontWeight.w700))),
                    for (var i = 0; i < lead; i++) const SizedBox(),
                    for (final d in days)
                      InkWell(
                        onTap: () => showDialog(
                          context: context,
                          builder: (c) => AlertDialog(
                            title: Text(fmtDate(d['date'])),
                            content: Text([statusLabel(d['status'] as String?), if ((d['workedMin'] ?? 0) > 0) 'Worked ${hm(d['workedMin'] as num)}', if (d['reason'] != null) '${d['reason']}', if (d['warning'] != null) '⚠ ${d['warning']}'].join('\n')),
                          ),
                        ),
                        child: Container(
                          margin: const EdgeInsets.all(2),
                          decoration: BoxDecoration(color: _color(d['status'] as String?).withValues(alpha: 0.12), borderRadius: BorderRadius.circular(8)),
                          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                            Text('${int.parse((d['date'] as String).substring(8))}', style: const TextStyle(fontWeight: FontWeight.w700)),
                            Text(statusLabel(d['status'] as String?), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 9, color: _color(d['status'] as String?))),
                          ]),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 80),
            ]);
          },
        ),
      );

  Future<void> _correction(BuildContext context) async {
    var type = 'missed_punch_out';
    var date = DateTime.now();
    TimeOfDay? time;
    final reason = TextEditingController();
    await sheet(
      context,
      StatefulBuilder(
        builder: (c, set) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Attendance correction', style: Theme.of(c).textTheme.titleLarge),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            value: type,
            decoration: const InputDecoration(labelText: 'Problem'),
            items: const [DropdownMenuItem(value: 'missed_punch_out', child: Text('Forgot punch-out')), DropdownMenuItem(value: 'missed_punch_in', child: Text('Forgot punch-in')), DropdownMenuItem(value: 'wrong_time', child: Text('Wrong time'))],
            onChanged: (v) => set(() => type = v!),
          ),
          ListTile(title: Text('Date: ${fmtDate(ymd(date))}'), trailing: const Icon(Icons.calendar_today), onTap: () async {
            final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 60)), lastDate: DateTime.now(), initialDate: date);
            if (d != null) set(() => date = d);
          }),
          ListTile(title: Text('Correct time: ${time?.format(c) ?? 'choose'}'), trailing: const Icon(Icons.schedule), onTap: () async {
            final t = await showTimePicker(context: c, initialTime: TimeOfDay.now());
            if (t != null) set(() => time = t);
          }),
          TextField(controller: reason, decoration: const InputDecoration(labelText: 'Reason')),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () async {
              if (time == null) return;
              final at = DateTime(date.year, date.month, date.day, time!.hour, time!.minute).toUtc().toIso8601String();
              final ok = await run(c, () => Api.I.post('/attendance/corrections', {
                    'workDate': ymd(date), 'correctionType': type, 'reason': reason.text,
                    if (type == 'missed_punch_out') 'requestedOut': at else 'requestedIn': at,
                  }), 'Sent to your manager');
              if (ok && c.mounted) Navigator.pop(c);
            },
            child: const Text('Send'),
          ),
        ]),
      ),
    );
  }
}
