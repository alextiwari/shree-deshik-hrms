import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import 'common.dart';

const kinds = {'full_day': 'Full day', 'half_day': 'Half day', 'hourly': 'Hourly', 'emergency': 'Emergency', 'late_arrival': 'Late coming', 'early_departure': 'Early going', 'short_break': 'Short break', 'wfh': 'WFH'};
class LeaveScreen extends StatefulWidget { final String? start; const LeaveScreen({super.key, this.start}); @override State<LeaveScreen> createState() => _S(); }
class _S extends State<LeaveScreen> {
  int k = 0;
  @override void didUpdateWidget(LeaveScreen o) { super.didUpdateWidget(o); if (widget.start != null && widget.start != o.start && kinds.containsKey(widget.start)) WidgetsBinding.instance.addPostFrameCallback((_) => _apply(context, widget.start!)); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: const Text('Leave & permissions')),
    floatingActionButton: FloatingActionButton.extended(onPressed: () => _apply(c, 'full_day'), icon: const Icon(Icons.add), label: const Text('Apply')),
    body: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/me/leave/balances'), await Api.I.get('/me/leave')], builder: (c, d, reload) => ListView(padding: const EdgeInsets.all(12), children: [
      Wrap(spacing: 8, runSpacing: 8, children: [for (final b in (d[0] as List).where((b) => (b['allocated'] ?? 0) > 0)) SizedBox(width: 160, child: Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(b['name'], style: const TextStyle(fontSize: 12)), Text('${b['available']} / ${b['allocated']}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700))]))))]),
      const SizedBox(height: 8),
      for (final l in d[1] as List) Card(child: ListTile(title: Text('${kinds[l['request_kind']]}${l['type_name'] != null ? ' · ${l['type_name']}' : ''}'), subtitle: Text('${dmy(l['from_date'])}${l['to_date'] != l['from_date'] ? ' – ${dmy(l['to_date'])}' : ''}${l['hours'] != null ? ' · ${l['hours']} h' : ''}\n${l['reason']}'), isThreeLine: true, trailing: chip(l['status']),
        onLongPress: l['status'] == 'pending' ? () async { await Api.I.post('/me/leave/${l['id']}/cancel'); reload(); } : null))])));

  Future<void> _apply(BuildContext c, String kind) async {
    final bal = List.from(await Api.I.get('/me/leave/balances')); if (!c.mounted) return;
    String rk = kind; int? type; DateTime from = DateTime.now(), to = DateTime.now(); String? session; double? hours; File? file; final reason = TextEditingController();
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) {
      final perm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(rk);
      return Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('New request', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)), const SizedBox(height: 10),
        Wrap(spacing: 6, children: [for (final e in kinds.entries) ChoiceChip(label: Text(e.value), selected: rk == e.key, onSelected: (_) => set(() => rk = e.key))]),
        if (!perm && rk != 'wfh') DropdownButtonFormField<int>(value: type, decoration: const InputDecoration(labelText: 'Leave type'), items: [for (final b in bal.where((b) => b['code'] != 'PERM')) DropdownMenuItem(value: b['leave_type_id'] as int, child: Text('${b['name']} ${b['is_paid'] == true ? '(paid)' : '(unpaid)'}'))], onChanged: (v) => set(() => type = v)),
        ListTile(title: Text('Date: ${dmy(ymd(from))}${rk == 'full_day' || rk == 'wfh' ? ' → ${dmy(ymd(to))}' : ''}'), trailing: const Icon(Icons.date_range), onTap: () async {
          if (rk == 'full_day' || rk == 'wfh') { final r = await showDateRangePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365))); if (r != null) set(() { from = r.start; to = r.end; }); }
          else { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365)), initialDate: from); if (d != null) set(() => from = to = d); } }),
        if (rk == 'half_day' || rk == 'emergency') Wrap(spacing: 6, children: [for (final s in ['first_half', 'second_half']) ChoiceChip(label: Text(s.replaceAll('_', ' ')), selected: session == s, onSelected: (v) => set(() => session = v ? s : null))]),
        if (perm) Wrap(spacing: 6, children: [for (final h in [1.0, 2.0, 3.0]) ChoiceChip(label: Text('${h.toInt()} h'), selected: hours == h, onSelected: (_) => set(() => hours = h)), SizedBox(width: 110, child: TextField(keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Custom h', isDense: true), onChanged: (v) => hours = double.tryParse(v)))]),
        const SizedBox(height: 8), TextField(controller: reason, decoration: const InputDecoration(labelText: 'Reason'), maxLines: 2),
        TextButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); if (r?.files.single.path != null) set(() => file = File(r!.files.single.path!)); }, icon: const Icon(Icons.attach_file), label: Text(file == null ? 'Attach document (optional)' : file!.path.split('/').last)),
        FilledButton(onPressed: () async {
          try {
            String? att; if (file != null) att = (await Api.I.upload('/me/files?purpose=document', file!))['id'];
            final r = await Api.I.post('/me/leave', {'request_kind': rk, 'leave_type_id': type, 'from_date': ymd(from), 'to_date': ymd(to), 'half_day_session': session, 'hours': perm ? hours : null, 'reason': reason.text, 'attachment_file_id': att}..removeWhere((k, v) => v == null));
            if (c.mounted) { Navigator.pop(c); toast(c, 'Submitted · ${r['workflow']['pending_approvers']} approver(s) notified'); } setState(() => k++);
          } catch (e) { toast(c, e.toString(), error: true); } }, child: const Text('Submit request'))])));
    }));
  }
}
