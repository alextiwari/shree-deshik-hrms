import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../core/api.dart';
import 'common.dart';

class AttendanceScreen extends StatefulWidget { const AttendanceScreen({super.key}); @override State<AttendanceScreen> createState() => _S(); }
class _S extends State<AttendanceScreen> {
  DateTime month = DateTime(DateTime.now().year, DateTime.now().month);
  @override Widget build(BuildContext c) {
    final period = DateFormat('yyyy-MM').format(month);
    return Scaffold(appBar: AppBar(title: const Text('My attendance'), actions: [
      IconButton(onPressed: () => setState(() => month = DateTime(month.year, month.month - 1)), icon: const Icon(Icons.chevron_left)),
      Center(child: Text(DateFormat('MMM yyyy').format(month))), IconButton(onPressed: () => setState(() => month = DateTime(month.year, month.month + 1)), icon: const Icon(Icons.chevron_right))]),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => _correction(c), icon: const Icon(Icons.edit_calendar), label: const Text('Correction')),
      body: Loader<Map>(key: ValueKey(period), load: () async => Map.from(await Api.I.get('/me/attendance?period=$period')), builder: (c, d, _) {
        final s = d['summary'] as Map; final days = d['days'] as List;
        return ListView(padding: const EdgeInsets.all(12), children: [
          Wrap(spacing: 6, runSpacing: 6, children: [for (final k in ['present', 'half_day', 'absent', 'on_leave', 'late', 'missed_punch']) chip('$k ${s[k]}')]),
          const SizedBox(height: 10),
          for (final day in days.reversed) Card(child: ListTile(dense: true,
            title: Text(DateFormat('EEE, d MMM').format(DateTime.parse(day['date']))),
            subtitle: Text([if (day['punch_in_at'] != null) '${hhmm(day['punch_in_at'])} → ${hhmm(day['punch_out_at'])}', if ((day['worked_minutes'] ?? 0) > 0) '${(day['worked_minutes'] / 60).toStringAsFixed(1)} h', if ((day['late_minutes'] ?? 0) > 0 && day['late_waived'] != true) 'late ${day['late_minutes']}m'].join(' · ')),
            trailing: chip(day['status'])))]);
      }));
  }
  Future<void> _correction(BuildContext c) async {
    final reason = TextEditingController(); DateTime date = DateTime.now(); TimeOfDay? tin, tout;
    await showModalBottomSheet(context: c, isScrollControlled: true, builder: (c) => StatefulBuilder(builder: (c, set) => Padding(padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(c).viewInsets.bottom + 20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('Missed punch correction', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
      ListTile(title: Text('Date: ${dmy(ymd(date))}'), trailing: const Icon(Icons.calendar_today), onTap: () async { final d = await showDatePicker(context: c, firstDate: DateTime.now().subtract(const Duration(days: 60)), lastDate: DateTime.now(), initialDate: date); if (d != null) set(() => date = d); }),
      Row(children: [Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: const TimeOfDay(hour: 9, minute: 0)); set(() => tin = t); }, child: Text(tin == null ? 'Correct in' : tin!.format(c)))), const SizedBox(width: 8),
        Expanded(child: OutlinedButton(onPressed: () async { final t = await showTimePicker(context: c, initialTime: const TimeOfDay(hour: 18, minute: 0)); set(() => tout = t); }, child: Text(tout == null ? 'Correct out' : tout!.format(c))))]),
      const SizedBox(height: 8), TextField(controller: reason, decoration: const InputDecoration(labelText: 'Reason'), maxLines: 2), const SizedBox(height: 12),
      FilledButton(onPressed: () async { String? f(TimeOfDay? t) => t == null ? null : '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
        try { await Api.I.post('/me/attendance/corrections', {'work_date': ymd(date), 'requested_in': f(tin), 'requested_out': f(tout), 'reason': reason.text}); if (c.mounted) { Navigator.pop(c); toast(c, 'Sent to your manager'); } } catch (e) { toast(c, e.toString(), error: true); } }, child: const Text('Submit'))]))));
  }
}
