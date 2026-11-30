import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import '../core/lang.dart';

class AttendanceScreen extends StatefulWidget { final String? start; const AttendanceScreen({super.key, this.start}); @override State<AttendanceScreen> createState() => _S(); }
class _S extends State<AttendanceScreen> {
  DateTime month = DateTime(DateTime.now().year, DateTime.now().month);
  @override void didUpdateWidget(AttendanceScreen o) { super.didUpdateWidget(o); if (widget.start == 'correction' && o.start != 'correction') WidgetsBinding.instance.addPostFrameCallback((_) => _correction(context)); }

  Color _col(String s, bool late) => switch (s) { 'present' => late ? Brand.warn : Brand.ok, 'half_day' || 'short_hours' => Brand.warn, 'absent' || 'missed_punch' => Brand.err, 'on_leave' => Brand.blue, _ => Colors.transparent };

  @override Widget build(BuildContext c) {
    final period = DateFormat('yyyy-MM').format(month); final t = Theme.of(c); final muted = t.colorScheme.onSurfaceVariant; final dark = t.brightness == Brightness.dark;
    return Scaffold(body: Column(children: [
      PageTitle(L.t('Attendance'), sub: L.t('Your punches, hours and calendar'), action: TextButton.icon(onPressed: () => _correction(c), icon: const Icon(Icons.edit_calendar, size: 18), label: Text(L.t('Correction')))),
      Expanded(child: Loader<Map>(key: ValueKey(period), load: () async => Map.from(await Api.I.get('/me/attendance?period=$period')), builder: (c, d, _) {
        final s = d['summary'] as Map; final days = (d['days'] as List).cast<Map>(); final byDate = {for (final x in days) x['date'] as String: x};
        final first = DateTime(month.year, month.month, 1); final lead = first.weekday % 7; final count = DateTime(month.year, month.month + 1, 0).day; final todayS = ymd(DateTime.now());
        final worked = days.fold<int>(0, (a, x) => a + ((x['worked_minutes'] ?? 0) as num).toInt());
        Widget stat(String v, String l) => Expanded(child: Card(child: Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Column(children: [Text(v, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), Text(l, style: TextStyle(fontSize: 11, color: muted, fontWeight: FontWeight.w600))]))));
        Widget legend(Color col, String l) => Row(mainAxisSize: MainAxisSize.min, children: [Container(width: 8, height: 8, decoration: BoxDecoration(color: col, shape: BoxShape.circle)), const SizedBox(width: 4), Text(l, style: TextStyle(fontSize: 10.5, color: muted))]);
        final recent = days.where((x) => x['punch_in_at'] != null).toList().reversed.take(10);
        return ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Card(child: Padding(padding: const EdgeInsets.all(14), child: Column(children: [
            Row(children: [IconButton(onPressed: () => setState(() => month = DateTime(month.year, month.month - 1)), icon: const Icon(Icons.chevron_left)), Expanded(child: Text(DateFormat('MMMM yyyy').format(month), textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5))),
              IconButton(onPressed: month.isBefore(DateTime(DateTime.now().year, DateTime.now().month)) ? () => setState(() => month = DateTime(month.year, month.month + 1)) : null, icon: const Icon(Icons.chevron_right))]),
            const SizedBox(height: 6),
            GridView.count(crossAxisCount: 7, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 5, crossAxisSpacing: 5, childAspectRatio: 1.05, children: [
              for (final w in ['S', 'M', 'T', 'W', 'T', 'F', 'S']) Center(child: Text(w, style: TextStyle(fontSize: 11, color: muted, fontWeight: FontWeight.w700))),
              for (var i = 0; i < lead; i++) const SizedBox(),
              for (var dd = 1; dd <= count; dd++) Builder(builder: (_) {
                final ds = ymd(DateTime(month.year, month.month, dd)); final x = byDate[ds]; final st = (x?['status'] ?? '') as String; final late = ((x?['late_minutes'] ?? 0) as num) > 0 && x?['late_waived'] != true; final col = _col(st, late);
                return InkWell(borderRadius: BorderRadius.circular(11), onTap: x == null ? null : () => _day(c, x), child: Container(decoration: BoxDecoration(color: col == Colors.transparent ? null : col.withValues(alpha: dark ? .2 : .12), borderRadius: BorderRadius.circular(11), border: ds == todayS ? Border.all(color: Brand.orange, width: 2) : null),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Text('$dd', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: ['weekly_off', 'holiday'].contains(st) ? muted : null)), const SizedBox(height: 3), Container(width: 5, height: 5, decoration: BoxDecoration(shape: BoxShape.circle, color: col == Colors.transparent ? t.colorScheme.outline : col))])));
              })]),
            const SizedBox(height: 10), Wrap(spacing: 12, runSpacing: 6, children: [legend(Brand.ok, 'Present'), legend(Brand.warn, 'Late / half'), legend(Brand.blue, 'Leave'), legend(Brand.err, 'Absent'), legend(t.colorScheme.outline, 'Week off')])]))),
          const SizedBox(height: 12),
          Row(children: [stat('${s['present'] ?? 0}', 'Present'), const SizedBox(width: 8), stat('${s['late'] ?? 0}', 'Late'), const SizedBox(width: 8), stat('${worked ~/ 60}h', 'Hours'), const SizedBox(width: 8), stat('${((s['overtime_minutes'] ?? 0) as num).toInt() ~/ 60}h', 'OT')]),
          const SizedBox(height: 14), Section(L.t('Recent days'), action: 'Request correction', onAction: () => _correction(c)),
          Card(child: Column(children: [if (recent.isEmpty) Padding(padding: EdgeInsets.all(20), child: Text(L.t('No punches this month yet'))),
            for (final x in recent) ListTile(onTap: () => _day(c, x),
              leading: Container(width: 46, padding: const EdgeInsets.symmetric(vertical: 6), decoration: BoxDecoration(color: statusColor(x['status']).withValues(alpha: .12), borderRadius: BorderRadius.circular(12)), child: Column(children: [Text(DateFormat('d').format(DateTime.parse(x['date'])), style: TextStyle(fontWeight: FontWeight.w800, color: statusColor(x['status']))), Text(DateFormat('EEE').format(DateTime.parse(x['date'])), style: TextStyle(fontSize: 10, color: statusColor(x['status'])))])),
              title: Text('${hhmm(x['punch_in_at'])} → ${x['punch_out_at'] == null ? 'working' : hhmm(x['punch_out_at'])}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              subtitle: Text([if ((x['worked_minutes'] ?? 0) > 0) hm((x['worked_minutes'] as num).toInt()), if ((x['late_minutes'] ?? 0) > 0 && x['late_waived'] != true) 'late ${x['late_minutes']}m'].join(' · ')),
              trailing: chip(((x['late_minutes'] ?? 0) > 0 && x['late_waived'] != true && x['status'] == 'present') ? 'late' : x['status']))])),
        ]))]);
      })),
    ]));
  }

  void _day(BuildContext c, Map x) => showModalBottomSheet(context: c, builder: (c) => Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    Text(DateFormat('EEEE, d MMMM').format(DateTime.parse(x['date'])), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
    for (final e in {'Status': (x['status'] ?? '').toString().replaceAll('_', ' '), 'First punch in': hhmm(x['punch_in_at']), 'Last punch out': hhmm(x['punch_out_at']), 'Worked': hm(((x['worked_minutes'] ?? 0) as num).toInt()), 'Late': '${x['late_minutes'] ?? 0} min', 'Overtime': hm(((x['overtime_minutes'] ?? 0) as num).toInt())}.entries)
      Padding(padding: const EdgeInsets.symmetric(vertical: 5), child: Row(children: [Expanded(child: Text(e.key)), Text(e.value, style: const TextStyle(fontWeight: FontWeight.w700))])),
    for (final n in (x['notes'] as List? ?? [])) Text('• $n', style: const TextStyle(fontSize: 12)),
  ])));

  Future<void> _correction(BuildContext c) async {
    final reason = TextEditingController(); DateTime date = DateTime.now(); TimeOfDay? tin, tout;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(L.t('Missed punch correction'), style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 4), Text(L.t('Goes to your manager for approval'), style: TextStyle(fontSize: 12.5)), const SizedBox(height: 8),
      ListTile(contentPadding: EdgeInsets.zero, title: Text('Date: ${dmy(ymd(date))}'), trailing: const Icon(Icons.calendar_today), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 60)), lastDate: DateTime.now(), initialDate: date); if (d != null) set(() => date = d); }),
      Row(children: [Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: const TimeOfDay(hour: 9, minute: 30)); set(() => tin = t); }, child: Text(tin == null ? 'Correct in time' : tin!.format(c)))), const SizedBox(width: 8),
        Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: const TimeOfDay(hour: 18, minute: 30)); set(() => tout = t); }, child: Text(tout == null ? 'Correct out time' : tout!.format(c))))]),
      const SizedBox(height: 10), TextField(controller: reason, decoration: InputDecoration(labelText: L.t('Reason'), suffixIcon: MicButton(controller: reason)), maxLines: 2), const SizedBox(height: 14),
      FilledButton(onPressed: () async { String? f(TimeOfDay? t) => t == null ? null : '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
        try { await Api.I.post('/me/attendance/corrections', {'work_date': ymd(date), 'requested_in': f(tin), 'requested_out': f(tout), 'reason': reason.text}); if (c.mounted) { Navigator.pop(c); toast(c, L.t('Sent to your manager ✓')); } } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); } }, child: Text(L.t('Submit')))]))));
  }
}
