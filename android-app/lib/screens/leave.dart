import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import '../core/lang.dart';

const kinds = {'full_day': 'Full day', 'half_day': 'Half day', 'hourly': 'Hourly', 'emergency': 'Emergency', 'late_arrival': 'Late coming', 'early_departure': 'Early going', 'short_break': 'Short break', 'wfh': 'WFH'};
class LeaveScreen extends StatefulWidget { final String? start; const LeaveScreen({super.key, this.start}); @override State<LeaveScreen> createState() => _S(); }
class _S extends State<LeaveScreen> {
  int k = 0;
  @override void didUpdateWidget(LeaveScreen o) { super.didUpdateWidget(o); if (widget.start != null && widget.start != o.start && kinds.containsKey(widget.start)) WidgetsBinding.instance.addPostFrameCallback((_) => _apply(context, widget.start!)); }
  String filter = 'all';
  static const _grad = [[Color(0xFFE06A37), Color(0xFFC24E1C)], [Color(0xFF2563EB), Color(0xFF1E40AF)], [Color(0xFF12A150), Color(0xFF0B7A3B)], [Color(0xFF7C3AED), Color(0xFF5B21B6)], [Color(0xFF0E9384), Color(0xFF0B6B60)]];
  @override Widget build(BuildContext c) { final muted = Theme.of(c).colorScheme.onSurfaceVariant; return Scaffold(body: Column(children: [
    PageTitle(L.t('Leave'), sub: 'Balance as on ${dmy(ymd(DateTime.now()))}'),
    Expanded(child: Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/me/leave/balances'), await Api.I.get('/me/leave')], builder: (c, d, reload) {
      final bals = (d[0] as List).where((b) => (b['allocated'] ?? 0) > 0).toList();
      final reqs = (d[1] as List).where((l) => filter == 'all' || (filter == 'leave' ? ['full_day', 'half_day', 'wfh'].contains(l['request_kind']) : filter == 'permission' ? ['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(l['request_kind']) : l['request_kind'] == 'emergency')).toList();
      return ListView(padding: const EdgeInsets.symmetric(vertical: 14), children: [
        if (bals.isNotEmpty) SizedBox(height: 112, child: ListView.separated(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 14), itemCount: bals.length, separatorBuilder: (_, __) => const SizedBox(width: 10), itemBuilder: (_, i) {
          final b = bals[i]; final g = _grad[i % _grad.length]; final av = num.tryParse('${b['available']}') ?? 0, al = num.tryParse('${b['allocated']}') ?? 1;
          return Container(width: 138, padding: const EdgeInsets.all(13), decoration: BoxDecoration(gradient: LinearGradient(colors: g, begin: Alignment.topLeft, end: Alignment.bottomRight), borderRadius: BorderRadius.circular(18)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${b['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 11.5)), const Spacer(),
              Text.rich(TextSpan(children: [TextSpan(text: '$av', style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800)), TextSpan(text: ' / $al', style: const TextStyle(fontSize: 12, color: Colors.white70))]), style: const TextStyle(color: Colors.white)),
              const SizedBox(height: 6), ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: (av / (al == 0 ? 1 : al)).clamp(0, 1).toDouble(), minHeight: 6, backgroundColor: Colors.white24, color: Colors.white))]));
        })),
        Padding(padding: const EdgeInsets.fromLTRB(14, 14, 14, 0), child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          FilledButton.icon(onPressed: () => _apply(c, 'full_day'), icon: const Icon(Icons.add), label: Text(L.t('Apply for leave / permission'))), const SizedBox(height: 14),
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [for (final e in const {'all': 'All', 'leave': 'Leave', 'permission': 'Permission', 'emergency': 'Emergency'}.entries) Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(e.value), selected: filter == e.key, showCheckmark: false, selectedColor: Brand.orange.withValues(alpha: .15), labelStyle: TextStyle(fontWeight: FontWeight.w700, color: filter == e.key ? Brand.orange : null), onSelected: (_) => setState(() => filter = e.key)))])),
          const SizedBox(height: 14), Section(L.t('My requests')),
          Card(child: Column(children: [if (reqs.isEmpty) Padding(padding: EdgeInsets.all(22), child: Text(L.t('No requests yet'))),
            for (final l in reqs) ListTile(
              leading: IconBox(l['status'] == 'approved' ? Icons.check_circle_outline : l['status'] == 'rejected' ? Icons.cancel_outlined : Icons.hourglass_top, statusColor(l['status']), size: 40),
              title: Text('${kinds[l['request_kind']]}${l['type_name'] != null ? ' · ${l['type_name']}' : ''}${l['hours'] != null ? ' · ${l['hours']} h' : ''}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              subtitle: Text('${dmy(l['from_date'])}${l['to_date'] != l['from_date'] ? ' – ${dmy(l['to_date'])}' : ''} · ${l['reason'] ?? ''}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: muted)),
              trailing: chip(l['status']),
              onLongPress: l['status'] == 'pending' ? () async { await Api.I.post('/me/leave/${l['id']}/cancel'); reload(); } : null)])),
          if (reqs.any((l) => l['status'] == 'pending')) Padding(padding: const EdgeInsets.only(top: 8), child: Text(L.t('Long-press a pending request to cancel it'), textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, color: muted))),
        ])))]);
    })),
  ])); }

  Future<void> _apply(BuildContext c, String kind) async {
    final bal = List.from(await Api.I.get('/me/leave/balances')); if (!c.mounted) return;
    String rk = kind; int? type; DateTime from = DateTime.now(), to = DateTime.now(); String? session; double? hours; File? file; final reason = TextEditingController();
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) {
      final perm = ['hourly', 'late_arrival', 'early_departure', 'short_break'].contains(rk);
      return Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(L.t('New request'), style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
        Wrap(spacing: 6, children: [for (final e in kinds.entries) ChoiceChip(label: Text(e.value), selected: rk == e.key, onSelected: (_) => set(() => rk = e.key))]),
        if (!perm && rk != 'wfh') DropdownButtonFormField<int>(value: type, decoration: InputDecoration(labelText: L.t('Leave type')), items: [for (final b in bal.where((b) => b['code'] != 'PERM')) DropdownMenuItem(value: b['leave_type_id'] as int, child: Text('${b['name']} ${b['is_paid'] == true ? '(paid)' : '(unpaid)'}'))], onChanged: (v) => set(() => type = v)),
        ListTile(title: Text('Date: ${dmy(ymd(from))}${rk == 'full_day' || rk == 'wfh' ? ' → ${dmy(ymd(to))}' : ''}'), trailing: const Icon(Icons.date_range), onTap: () async {
          if (rk == 'full_day' || rk == 'wfh') { final r = await showDateRangePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365))); if (r != null) set(() { from = r.start; to = r.end; }); }
          else { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now().add(const Duration(days: 365)), initialDate: from); if (d != null) set(() => from = to = d); } }),
        if (rk == 'half_day' || rk == 'emergency') Wrap(spacing: 6, children: [for (final s in ['first_half', 'second_half']) ChoiceChip(label: Text(s.replaceAll('_', ' ')), selected: session == s, onSelected: (v) => set(() => session = v ? s : null))]),
        if (perm) Wrap(spacing: 6, children: [for (final h in [1.0, 2.0, 3.0]) ChoiceChip(label: Text('${h.toInt()} h'), selected: hours == h, onSelected: (_) => set(() => hours = h)), SizedBox(width: 110, child: TextField(keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Custom h', isDense: true), onChanged: (v) => hours = double.tryParse(v)))]),
        const SizedBox(height: 8), TextField(controller: reason, decoration: InputDecoration(labelText: L.t('Reason'), suffixIcon: MicButton(controller: reason)), maxLines: 2),
        TextButton.icon(onPressed: () async { final r = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png']); if (r?.files.single.path != null) set(() => file = File(r!.files.single.path!)); }, icon: const Icon(Icons.attach_file), label: Text(file == null ? 'Attach document (optional)' : file!.path.split('/').last)),
        FilledButton(onPressed: () async {
          try {
            String? att; if (file != null) att = (await Api.I.upload('/me/files?purpose=document', file!))['id'];
            final r = await Api.I.post('/me/leave', {'request_kind': rk, 'leave_type_id': type, 'from_date': ymd(from), 'to_date': ymd(to), 'half_day_session': session, 'hours': perm ? hours : null, 'reason': reason.text, 'attachment_file_id': att}..removeWhere((k, v) => v == null));
            if (c.mounted) { Navigator.pop(c); toast(c, 'Submitted · ${r['workflow']['pending_approvers']} approver(s) notified'); } setState(() => k++);
          } catch (e) { toast(c, e.toString(), error: true); } }, child: Text(L.t('Submit request')))])));
    }));
  }
}
