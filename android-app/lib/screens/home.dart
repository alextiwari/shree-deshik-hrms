import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/location.dart';
import '../core/reminders.dart';
import '../core/theme.dart';
import 'common.dart';

class HomeScreen extends StatefulWidget { final void Function(int, [String?]) go; const HomeScreen({super.key, required this.go}); @override State<HomeScreen> createState() => _S(); }
class _S extends State<HomeScreen> {
  Map? me, today; List ann = []; bool busy = false; final player = AudioPlayer(); Map<String, String> sounds = {};
  @override void initState() { super.initState(); load(); }
  Future<void> load() async {
    try {
      final r = await Future.wait([Api.I.get('/auth/me'), Api.I.get('/me/attendance/today'), Api.I.get('/me/announcements'), Api.I.get('/me/audio')]);
      final audio = r[3] as Map; final lib = audio['library'] as List;
      for (final e in audio['events'] as List) { final c = lib.where((l) => l['id'] == e['clip_id']).toList(); if (c.isNotEmpty && e['muted'] != true) sounds[e['event_key']] = c.first['file_id']; }
      setState(() { me = r[0] as Map; today = r[1] as Map; ann = r[2] as List; });
      if (today?['gps']?['session_active'] == true && !Tracker.I.running) Tracker.I.start();
      Reminders.syncToday();
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  Future<void> play(String ev) async { final f = sounds[ev]; if (f == null) return; try { await player.play(UrlSource(Api.I.fileUrl(f))); } catch (_) {} }
  Future<void> punch() async {
    setState(() => busy = true);
    try {
      final consent = today?['gps']?['consent'] == true; final pos = consent ? await Tracker.current() : null;
      final body = <String, dynamic>{ if (pos != null) ...{'latitude': pos.latitude, 'longitude': pos.longitude, 'accuracy_m': pos.accuracy}};
      final a = today?['attendance'];
      if (a == null || a['punch_in_at'] == null) {
        final r = await Api.I.post('/me/attendance/punch-in', {...body, 'duty_type': 'site'});
        await play(r['sound_event']); Future.delayed(const Duration(milliseconds: 1400), () => play('attendance_success'));
        if (r['tracking'] == 'started') await Tracker.I.start();
        final g = r['geofence']; if (mounted) toast(context, 'Punched in ${hhmm(r['punch_in_at'])}${g == null ? '' : g['within'] == true ? ' · inside site' : ' · ${g['distance_m']} m from site'}');
      } else {
        final r = await Api.I.post('/me/attendance/punch-out', body); await Tracker.I.stop(); await play('checkout_thanks');
        if (mounted) toast(context, 'Punched out · tracking ${r['tracking']}');
      }
      await load();
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext c) {
    final t = Theme.of(c); final e = me?['employee']; final a = today?['attendance']; final gps = today?['gps'];
    final inDone = a?['punch_in_at'] != null, outDone = a?['punch_out_at'] != null;
    final h = DateTime.now().hour; final greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    Widget tile(IconData i, String l, int tab, [String? s]) => InkWell(onTap: () => widget.go(tab, s), child: Column(children: [Container(width: 52, height: 52, decoration: BoxDecoration(color: t.colorScheme.primary.withOpacity(.1), borderRadius: BorderRadius.circular(16)), child: Icon(i, color: t.colorScheme.primary)), const SizedBox(height: 6), Text(l, style: const TextStyle(fontSize: 11.5), textAlign: TextAlign.center)]));
    return RefreshIndicator(onRefresh: load, child: ListView(padding: EdgeInsets.zero, children: [
      Container(padding: EdgeInsets.fromLTRB(20, MediaQuery.of(c).padding.top + 16, 20, 56), decoration: BoxDecoration(color: t.colorScheme.secondary, borderRadius: const BorderRadius.vertical(bottom: Radius.circular(26))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [ClipRRect(borderRadius: BorderRadius.circular(9), child: Container(color: Colors.white, padding: const EdgeInsets.all(3), child: Image.asset('assets/logo.png', width: 30, height: 30))), const SizedBox(width: 10),
            Expanded(child: Text(Brand.company.toUpperCase(), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, letterSpacing: 1))),
            IconButton(onPressed: () => widget.go(4, 'notifications'), icon: const Icon(Icons.notifications_none, color: Colors.white))]),
          const SizedBox(height: 14), Text('$greet,', style: const TextStyle(color: Colors.white70)),
          Text('${e?['first_name'] ?? ''} ${e?['last_name'] ?? ''}', style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w700)),
          Text('${e?['employee_code'] ?? ''} · ${e?['designation'] ?? ''} · ${e?['site'] ?? ''}', style: const TextStyle(color: Colors.white70, fontSize: 12))])),
      Transform.translate(offset: const Offset(0, -40), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: Column(children: [
        Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [Expanded(child: Text('Shift ${today?['shift']?['start']?.toString().substring(0, 5) ?? '--'} – ${today?['shift']?['end']?.toString().substring(0, 5) ?? '--'}', style: const TextStyle(fontWeight: FontWeight.w600))), if (a?['in_within_geofence'] != null) chip(a['in_within_geofence'] == true ? 'inside site' : 'outside site')]),
          const SizedBox(height: 10),
          Row(children: [Expanded(child: _box('Punch in', hhmm(a?['punch_in_at']))), const SizedBox(width: 8), Expanded(child: _box('Punch out', hhmm(a?['punch_out_at'])))]),
          const SizedBox(height: 12),
          outDone ? const Text('✓ Attendance complete for today', textAlign: TextAlign.center) : FilledButton(onPressed: busy ? null : punch, style: FilledButton.styleFrom(backgroundColor: inDone ? t.colorScheme.secondary : t.colorScheme.primary), child: Text(busy ? 'Getting location…' : inDone ? 'PUNCH OUT' : 'PUNCH IN', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
          const SizedBox(height: 10),
          Row(children: [Icon(Icons.location_on, size: 16, color: gps?['consent'] == true ? Colors.green : Colors.grey), const SizedBox(width: 6),
            Expanded(child: Text(gps?['consent'] == true ? 'Location: ${gps?['session_active'] == true ? 'active during work session' : 'off duty'}${gps?['last_update'] != null ? ' · ${hhmm(gps?['last_update'])}${gps?['accuracy_m'] != null ? ' · ±${(gps!['accuracy_m'] as num).round()} m' : ''}' : ''}' : 'Location consent not given', style: const TextStyle(fontSize: 12))),
            if (gps?['consent'] != true) TextButton(onPressed: () async { await Api.I.post('/me/gps-consent', {'granted': true}); load(); }, child: const Text('Allow'))]),
        ]))),
        Card(child: Padding(padding: const EdgeInsets.all(14), child: GridView.count(crossAxisCount: 4, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 12, childAspectRatio: .82, children: [
          tile(Icons.flight_takeoff, 'Apply leave', 2, 'full_day'), tile(Icons.timer_outlined, 'Permission', 2, 'hourly'), tile(Icons.emergency_outlined, 'Emergency', 2, 'emergency'), tile(Icons.receipt_long, 'Add expense', 3, 'new'),
          tile(Icons.description_outlined, 'Payslips', 3, 'payslips'), tile(Icons.laptop, 'My assets', 4, 'assets'), tile(Icons.edit_note, 'Work log', 4, 'worklog'), tile(Icons.music_note_outlined, 'Sounds', 4, 'sounds')]))),
        for (final x in ann.take(3)) Card(child: ListTile(leading: Icon(Icons.campaign_outlined, color: t.colorScheme.primary), title: Text(x['title'], style: const TextStyle(fontWeight: FontWeight.w600)), subtitle: Text(x['body']))),
      ])))]));
  }
  Widget _box(String l, String v) => Container(padding: const EdgeInsets.all(10), decoration: BoxDecoration(border: Border.all(color: Colors.black12), borderRadius: BorderRadius.circular(12)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(l, style: const TextStyle(fontSize: 11, color: Colors.black54)), Text(v, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))]));
}
