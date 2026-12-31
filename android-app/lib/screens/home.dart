import 'dart:async';
import 'dart:io';
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../core/api.dart';
import '../core/location.dart';
import '../core/reminders.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'vastu.dart';
import 'ptks.dart';
import 'common.dart';
import 'tasks.dart';
import 'sitework.dart';
import 'construction.dart';
import 'insurance.dart';
import 'checklists.dart';
import 'today.dart';
import '../core/lang.dart';
import '../core/selfie_camera.dart';
import '../core/offline.dart';
import '../core/greet.dart';

class HomeScreen extends StatefulWidget { final void Function(int, [String?]) go; const HomeScreen({super.key, required this.go}); @override State<HomeScreen> createState() => _S(); }
class _S extends State<HomeScreen> with WidgetsBindingObserver {
  Map? me, today, month; List ann = []; bool busy = false; String busyText = ''; late final player = AudioPlayer(); Map<String, String> sounds = {}; Set<String> muted = {}; Timer? tick;

  @override void initState() { Tracker.warmUp();
    super.initState(); WidgetsBinding.instance.addObserver(this); load();
    tick = Timer.periodic(const Duration(seconds: 30), (_) { if (mounted) setState(() {}); });
    Reminders.pendingAction.addListener(_onAlarmAction);
    WidgetsBinding.instance.addPostFrameCallback((_) => _onAlarmAction());
  }
  @override void dispose() { WidgetsBinding.instance.removeObserver(this); tick?.cancel(); Reminders.pendingAction.removeListener(_onAlarmAction); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState s) { if (s == AppLifecycleState.resumed) { Reminders.stopAlarmSound(); load(); Tracker.warmUp(); } else if (s == AppLifecycleState.paused) { Tracker.coolDown(); } }

  Future<void> load() async {
    try { final n = await OfflinePunch.sync(); if (n > 0 && mounted) toast(context, '$n offline punch भेज दिए ✓'); } catch (_) {}
    try {
      final period = DateFormat('yyyy-MM').format(DateTime.now());
      final r = await Future.wait([Api.I.get('/auth/me'), Api.I.get('/me/attendance/today'), Api.I.get('/me/announcements'), Api.I.get('/me/audio'), Api.I.get('/me/attendance?period=$period').catchError((_) => null)]);
      final audio = r[3] as Map; final lib = audio['library'] as List;
      for (final e in audio['events'] as List) { final c = lib.where((l) => l['id'] == e['clip_id']).toList(); if (e['muted'] == true) { muted.add(e['event_key']); } else if (c.isNotEmpty) { sounds[e['event_key']] = c.first['file_id']; } }
      if (!mounted) return;
      setState(() { me = r[0] as Map; today = r[1] as Map; ann = r[2] as List; month = r[4] as Map?; });
      final pid = me?['employee']?['photo_file_id']; if (pid != null && Session.I.photo == null) { Session.I.cachePhoto(pid).then((_) { if (mounted) setState(() {}); }); }
      if (today?['gps']?['session_active'] == true && !Tracker.I.running) Tracker.I.start();
      await _syncAlarms();
      Reminders.syncToday();
      Api.I.get('/me/attendance/schedule?days=7').then((sc) => Reminders.scheduleAttendance(List.from(sc['days'] ?? []), (sc['pre_shift_reminder_minutes'] ?? 10) as int,
        punchedInToday: today?['attendance']?['punch_in_at'] != null)).catchError((_) {});
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }

  bool get punchedIn => today?['punched_in'] == true;
  DateTime? get firstIn => today?['attendance']?['punch_in_at'] == null ? null : DateTime.parse(today!['attendance']['punch_in_at']).toLocal();
  /// End of today's shift (overnight shifts end tomorrow). Without a shift: 9 hours after the first punch-in.
  DateTime? get shiftEnd {
    final s = today?['shift']; final fi = firstIn;
    if (s?['end'] != null && s?['start'] != null) {
      final e = (s['end'] as String).split(':'), st = (s['start'] as String).split(':'); final base = fi ?? DateTime.now();
      var end = DateTime(base.year, base.month, base.day, int.parse(e[0]), int.parse(e[1]));
      if (int.parse(e[0]) * 60 + int.parse(e[1]) <= int.parse(st[0]) * 60 + int.parse(st[1])) end = end.add(const Duration(days: 1));
      return end;
    }
    return fi?.add(const Duration(hours: 9));
  }
  /// Real work time today: finished sessions + the running one (breaks between punch out and punch in are not counted).
  int get realWorked { final closed = (num.tryParse('${today?['worked_closed_minutes'] ?? 0}') ?? 0).toInt(); final o = today?['open_session']; final run = o == null ? 0 : DateTime.now().difference(DateTime.parse('${o['in_at']}').toLocal()).inMinutes; return closed + (run < 0 ? 0 : run); }
  int get workedMinutes => firstIn == null ? 0 : (punchedIn ? DateTime.now() : DateTime.parse(today!['attendance']['punch_out_at'] ?? DateTime.now().toIso8601String()).toLocal()).difference(firstIn!).inMinutes;
  bool get shiftOver => punchedIn && shiftEnd != null && DateTime.now().isAfter(shiftEnd!);

  Future<void> _syncAlarms() async {
    final rem = today?['reminder']; if (rem?['enabled'] == false || !punchedIn || shiftEnd == null) { await Reminders.cancelPunchOutAlarms(); return; }
    final decl = (today?['declarations'] as List?) ?? []; final every = (rem?['repeat_every_minutes'] ?? 60) as int;
    var first = shiftEnd!;
    final lastStill = decl.where((d) => d['action'] == 'still_working' || d['action'] == 'reason').map((d) => DateTime.parse(d['created_at']).toLocal()).fold<DateTime?>(null, (a, b) => a == null || b.isAfter(a) ? b : a);
    if (lastStill != null && lastStill.isAfter(first)) first = lastStill.add(Duration(minutes: every));
    await Reminders.schedulePunchOutAlarms(first, everyMinutes: every);
  }

  void _onAlarmAction() {
    final a = Reminders.pendingAction.value; if (a == null || !mounted) return; Reminders.pendingAction.value = null;
    if (a == 'open_punch_in') { if (!punchedIn) punch(); return; }
    if (a == 'still_working') { _overtimeSheet(); } else { _shiftOverSheet(); }
  }
  Future<void> _declare(String action, [String? reason]) async {
    try { final r = await Api.I.post('/me/attendance/punch-out-reminder', {'action': action, if (reason != null && reason.isNotEmpty) 'reason': reason});
      final mins = (r['next_reminder_minutes'] ?? 60) as int; await Reminders.schedulePunchOutAlarms(DateTime.now().add(Duration(minutes: mins)), everyMinutes: mins);
      if (mounted && reason == null) toast(context, '${L.t('OK – फिर याद दिलाएँगे')} ${mins ~/ 60 > 0 ? '${mins ~/ 60} h' : '$mins min'}');
      load();
    } catch (e) { if (mounted) toast(context, e.toString(), error: true); }
  }
  /// "Still working" after shift end: overtime counts only with a reason; without one Shree asks to punch out.
  Future<void> _overtimeSheet() async {
    if (!punchedIn) return;
    final r = await askReason(context, title: L.t('Why are you doing overtime?'), hint: L.t('e.g. slab casting at site till 9 PM'), icon: Icons.timelapse,
      chips: const ['Site par kaam chal raha hai', 'Client meeting', 'Urgent report', 'Material delivery', 'Boss ne roka hai'], required: false,
      note: L.t('कारण देने पर ही overtime गिना जाएगा।'));
    if (r == null || r.isEmpty) {
      await _declare('still_working');
      if (mounted) toast(context, L.t('Overtime नहीं गिना जाएगा। काम ख़त्म हो तो punch out करें।'), error: true);
    } else { await _declare('still_working', r); if (mounted) toast(context, L.t('Overtime का कारण save हुआ – overtime गिना जाएगा ✓')); }
  }
  Future<void> _shiftOverSheet() async {
    if (!punchedIn) return;
    final reason = TextEditingController();
    final choice = await showModalBottomSheet<String>(context: context, isScrollControlled: true, builder: (c) => Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Center(child: IconBox(Icons.alarm_on, Brand.orange, size: 64)), const SizedBox(height: 10),
      Text(L.t('Shift is over'), textAlign: TextAlign.center, style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
      Text('Shift ended at ${shiftEnd == null ? '—' : DateFormat('hh:mm a').format(shiftEnd!)}. Punch out now, or tell us why you are still working.\nआपका समय पूरा हो गया – punch out करें या कारण लिखें।', textAlign: TextAlign.center, style: TextStyle(color: Theme.of(c).colorScheme.onSurfaceVariant)),
      const SizedBox(height: 16), FilledButton.icon(onPressed: () => Navigator.pop(c, 'out'), icon: const Icon(Icons.logout), label: Text(L.t('Punch out now'))), const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: () => Navigator.pop(c, 'still'), icon: const Icon(Icons.timelapse), label: Text(L.t('Still working – remind me in 1 hour'))), const SizedBox(height: 14),
      TextField(controller: reason, maxLines: 2, decoration: InputDecoration(labelText: L.t('Reason for staying late (optional)'), suffixIcon: MicButton(controller: reason), hintText: L.t('e.g. slab casting at site till 9 PM'))), const SizedBox(height: 8),
      TextButton.icon(onPressed: () => Navigator.pop(c, 'reason'), icon: const Icon(Icons.edit_note), label: Text(L.t('Save reason')))])));
    if (choice == 'out') { await punch(reason: reason.text.trim().isEmpty ? null : reason.text.trim()); }
    else if (choice == 'still') { if (reason.text.trim().isNotEmpty) { await _declare('still_working', reason.text.trim()); if (mounted) toast(context, L.t('Overtime का कारण save हुआ – overtime गिना जाएगा ✓')); } else { await _overtimeSheet(); } }
    else if (choice == 'reason' && reason.text.trim().isNotEmpty) { await _declare('reason', reason.text.trim()); }
  }

  /// Company sound from the server if one is set; otherwise the built-in tone that ships with the app (works offline).
  Future<void> play(String? ev) async { if (ev == null || muted.contains(ev)) return; final f = sounds[ev];
    try { if (f != null) { await player.play(UrlSource(Api.I.fileUrl(f))); } else { await player.play(AssetSource('sounds/$ev.wav')); } }
    catch (_) { try { await player.play(AssetSource('sounds/$ev.wav')); } catch (_) {} } }

  /// Selfie → accurate GPS → punch. Works from anywhere; the place, accuracy and distance from site are recorded.
  int _nowMin() { final n = DateTime.now(); return n.hour * 60 + n.minute; }
  int _hm(String t) { final p = t.split(':'); return int.parse(p[0]) * 60 + int.parse(p[1]); }
  Future<void> punch({String? reason, String? lateReason, String? earlyReason}) async {
    if (busy) return; final goingIn = !punchedIn;
    final plan = today?['plan']; final rules = today?['rules'] ?? {};
    // Late beyond grace → reason first (only the first punch-in of the day)
    if (goingIn && lateReason == null && plan?['working'] == true && plan?['start'] != null && today?['attendance']?['punch_in_at'] == null && rules['late_reason_required'] != false) {
      final late = _nowMin() - _hm(plan['start']) ; final grace = (plan['grace'] ?? 0) as int;
      if (late > grace) {
        lateReason = await askReason(context, title: '${L.t('आप late हैं')} – $late ${L.t('मिनट')}', hint: L.t('Late आने का कारण लिखें'), icon: Icons.schedule,
          chips: const ['Traffic', 'Bike / gaadi kharab', 'Site visit se aaya', 'Doctor', 'Ghar ka zaroori kaam', 'Baarish'], note: '${L.t('Office समय')} ${_t(plan['start'])}${grace > 0 ? ' (+$grace min)' : ''}');
        if (lateReason == null) return;
      }
    }
    // Leaving before shift end → reason first
    if (!goingIn && earlyReason == null && plan?['working'] == true && plan?['end'] != null && rules['early_reason_required'] != false && _hm(plan['end']) > _hm(plan['start'] ?? '00:00')) {
      final early = _hm(plan['end']) - _nowMin();
      if (early > 0) {
        earlyReason = await askReason(context, title: L.t('समय से पहले जा रहे हैं'), hint: L.t('जल्दी जाने का कारण लिखें'), icon: Icons.logout,
          chips: const ['Tabiyat theek nahi', 'Site visit', 'Bank / office kaam', 'Ghar par emergency', 'Boss se permission li hai'], note: '${L.t('Shift ख़त्म')} ${_t(plan['end'])} · $early ${L.t('मिनट पहले')}');
        if (earlyReason == null) return;
      }
    }
    if (!goingIn && reason == null && shiftOver) {
      final mins = DateTime.now().difference(shiftEnd!).inMinutes; final ask = (today?['reminder']?['ask_reason_after_minutes'] ?? 30) as int;
      if (mins >= ask && ((today?['declarations'] as List?) ?? []).where((d) => d['action'] == 'reason').isEmpty) {
        final r = TextEditingController();
        final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(L.t('Why so late?')), content: TextField(controller: r, maxLines: 2, decoration: InputDecoration(hintText: L.t('Reason for punching out late (optional)'))),
          actions: [TextButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Skip'))), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(L.t('Punch out')))]));
        if (ok != true) return; if (r.text.trim().isNotEmpty) reason = r.text.trim();
      }
    }
    Map<String, dynamic>? pendingBody; String? selfiePath;
    setState(() { busy = true; busyText = today?['selfie_mode'] == 'off' ? 'Getting location…' : 'Opening camera…'; });
    try {
      String? selfieId; final mode = (today?['selfie_mode'] ?? (today?['selfie_required'] == true ? 'required' : 'optional')) as String;
      // GPS starts now, while the camera is open → no waiting after the selfie
      final posF = Tracker.accurate(goodEnoughM: ((today?['reminder']?['min_accuracy_m'] ?? 50) as num).toDouble().clamp(10, 100) * .6, onProgress: (a) { if (mounted && busy) setState(() => busyText = 'Location accuracy ±${a.round()} m…'); });
      final x = mode == 'off' ? null : await takeSelfie(context); // always the FRONT camera (own camera screen)
      if (x == null && mode == 'required') throw ApiException(0, 'Selfie is required to punch ${goingIn ? 'in' : 'out'}');
      final consent = today?['gps']?['consent'] == true;
      final consentF = consent ? Future.value(null) : Api.I.post('/me/gps-consent', {'granted': true});
      // selfie upload runs at the same time as the GPS fix
      final upF = x == null ? Future<String?>.value(null) : Api.I.upload('/me/selfie', File(x.path)).then<String?>((v) => v['id'] as String?);
      setState(() => busyText = 'Getting exact location…');
      final pos = await posF; await consentF;
      if (Tracker.mockDetected) { try { await Api.I.post('/me/security/mock-location', {'action': goingIn ? 'punch in' : 'punch out'}); } catch (_) {}
        throw ApiException(0, L.t('Fake GPS / location-changer app मिला। उसे बंद (uninstall) करके फिर punch करें। Admin को सूचना भेज दी गई है।')); }
      selfiePath = x?.path; pendingBody = { if (pos != null) ...{'latitude': pos.latitude, 'longitude': pos.longitude, 'accuracy_m': pos.accuracy}, if (reason != null) 'reason': reason, if (goingIn) 'duty_type': 'site', if (lateReason != null) 'late_reason': lateReason, if (earlyReason != null) 'early_reason': earlyReason };
      if (x != null) { setState(() => busyText = 'Uploading selfie…'); selfieId = await upF; }
      setState(() => busyText = goingIn ? 'Punching in…' : 'Punching out…');
      final body = <String, dynamic>{ if (pos != null) ...{'latitude': pos.latitude, 'longitude': pos.longitude, 'accuracy_m': pos.accuracy}, if (selfieId != null) 'selfie_file_id': selfieId, if (reason != null) 'reason': reason,
        if (lateReason != null) 'late_reason': lateReason, if (earlyReason != null) 'early_reason': earlyReason };
      if (goingIn) {
        final r = await Api.I.post('/me/attendance/punch-in', {...body, 'duty_type': 'site'});
        play(r['sound_event']); Reminders.cancelTodayAttendance();
        if (mounted && (r['session_seq'] ?? 1) == 1) Greeter.show(context, inn: true, name: _fullName, lateMinutes: (r['late_minutes'] ?? 0) as int);
        if (r['tracking'] == 'started') await Tracker.I.start();
        final g = r['geofence']; final again = (r['session_seq'] ?? 1) > 1;
        if (mounted) toast(context, '${again ? 'Punched in again' : 'Punched in'} ${hhmm(r['session_in_at'] ?? r['punch_in_at'])}${g == null ? '' : g['within'] == true ? ' · inside site ✓' : ' · ${_dist(g['distance_m'])} from site'}${pos == null ? ' · location off' : ' · ±${pos.accuracy.round()} m'}');
      } else {
        final r = await Api.I.post('/me/attendance/punch-out', body); Tracker.I.stop(); Reminders.cancelPunchOutAlarms(); play('checkout_thanks');
        if (mounted) Greeter.show(context, inn: false, name: _fullName, workedMinutes: (r['worked_minutes'] ?? 0) as int);
        if (mounted) toast(context, 'Punched out ✓ · total work today ${hm((r['worked_minutes'] ?? 0) as int)}');
      }
      await load();
    } catch (e) {
      if (e is! ApiException && pendingBody != null) {   // no network → keep the punch on the phone, send later
        await OfflinePunch.save(goingIn ? 'in' : 'out', pendingBody, selfiePath);
        if (mounted) toast(context, 'Internet नहीं है – punch phone में save किया (${hhmm(DateTime.now().toIso8601String())})। Net आते ही अपने-आप भेज देंगे ✓');
      } else if (e is ApiException && e.toString().contains('LATE_REASON_REQUIRED') && mounted) {
        setState(() { busy = false; busyText = ''; });
        final r = await askReason(context, title: L.t('आप late हैं'), hint: L.t('Late आने का कारण लिखें'), icon: Icons.schedule, chips: const ['Traffic', 'Bike / gaadi kharab', 'Site visit se aaya', 'Doctor', 'Ghar ka zaroori kaam']);
        if (r != null) { await punch(reason: reason, lateReason: r); } return;
      } else if (e is ApiException && e.toString().contains('EARLY_REASON_REQUIRED') && mounted) {
        setState(() { busy = false; busyText = ''; });
        final r = await askReason(context, title: L.t('समय से पहले जा रहे हैं'), hint: L.t('जल्दी जाने का कारण लिखें'), icon: Icons.logout, chips: const ['Tabiyat theek nahi', 'Site visit', 'Bank / office kaam', 'Ghar par emergency']);
        if (r != null) { await punch(reason: reason, earlyReason: r); } return;
      } else if (mounted) { toast(context, e.toString(), error: true); }
    } finally { if (mounted) setState(() { busy = false; busyText = ''; }); }
  }
  String get _fullName { final e = me?['employee']; return '${e?['first_name'] ?? Session.I.name ?? ''} ${e?['last_name'] ?? ''}'.trim(); }
  String _dist(dynamic m) { final d = (m as num?)?.toInt() ?? 0; return d > 999 ? '${(d / 1000).toStringAsFixed(1)} km' : '$d m'; }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c); final dark = t.brightness == Brightness.dark; final muted = t.colorScheme.onSurfaceVariant;
    final e = me?['employee']; final a = today?['attendance']; final sessions = (today?['sessions'] as List?) ?? []; final gps = today?['gps'];
    final h = DateTime.now().hour; final greet = h < 12 ? 'Good morning ☀️' : h < 17 ? 'Good afternoon 🌤️' : 'Good evening 🌙';
    final name = '${e?['first_name'] ?? Session.I.name ?? ''} ${e?['last_name'] ?? ''}'.trim();
    final shift = today?['shift']; final shiftTxt = shift?['start'] == null ? 'No shift assigned – ask HR' : '${shift['name'] ?? 'Shift'} · ${_t(shift['start'])} – ${_t(shift['end'])}';
    final late = ((a?['late_minutes'] ?? 0) as num) > 0; final done = a != null && !punchedIn && a['punch_out_at'] != null;
    final open = today?['open_session'];
    final lastGeo = open != null ? open['in_within_geofence'] : (sessions.isNotEmpty ? sessions.last['out_within_geofence'] ?? sessions.last['in_within_geofence'] : null);
    final lastDist = open != null ? open['in_distance_m'] : (sessions.isNotEmpty ? sessions.last['out_distance_m'] ?? sessions.last['in_distance_m'] : null);
    final sum = month?['summary'];

    Widget tile(IconData i, String l, Color col, VoidCallback onTap) => InkWell(borderRadius: BorderRadius.circular(16), onTap: onTap, child: Column(mainAxisSize: MainAxisSize.min, children: [IconBox(i, col, size: 50), const SizedBox(height: 7), Text(l, textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600))]));
    Widget stat(String v, String l, Color col) => Expanded(child: Container(padding: const EdgeInsets.symmetric(vertical: 10), decoration: BoxDecoration(color: col.withValues(alpha: dark ? .18 : .1), borderRadius: BorderRadius.circular(14)), child: Column(children: [Text(v, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: col)), Text(l, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: col))])));

    final ring = SizedBox(width: 128, height: 128, child: Stack(alignment: Alignment.center, children: [
      SizedBox(width: 128, height: 128, child: CircularProgressIndicator(value: punchedIn && shiftEnd != null && firstIn != null ? (workedMinutes / shiftEnd!.difference(firstIn!).inMinutes.clamp(1, 100000)).clamp(0.0, 1.0) : 0, strokeWidth: 7, backgroundColor: t.colorScheme.outline, color: Brand.orange)),
      Material(color: Colors.transparent, child: InkWell(customBorder: const CircleBorder(), onTap: busy ? null : () => punch(), child: Ink(width: 108, height: 108, decoration: BoxDecoration(shape: BoxShape.circle,
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: punchedIn ? const [Brand.navy2, Brand.navy] : const [Brand.orange, Brand.orangeDeep]),
        boxShadow: [BoxShadow(color: (punchedIn ? Brand.navy : Brand.orange).withValues(alpha: .4), blurRadius: 18, offset: const Offset(0, 8))]),
        child: busy ? const Center(child: SizedBox(width: 30, height: 30, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 3)))
          : Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Icon(Icons.fingerprint, color: Colors.white, size: 34), const SizedBox(height: 2),
            Text(punchedIn ? 'PUNCH OUT' : done ? 'PUNCH IN\nAGAIN' : 'PUNCH IN', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 13.5, letterSpacing: .4, height: 1.1)),
            if (punchedIn) Text('${hm(realWorked)} worked', style: const TextStyle(color: Colors.white70, fontSize: 10))]))))]));

    final punchCard = Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Today · ${DateFormat('EEE, d MMM').format(DateTime.now())}', style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)), Text(shiftTxt, style: TextStyle(fontSize: 12, color: muted))])),
        if (a != null) chip(late ? 'late' : 'on time', icon: late ? Icons.schedule : Icons.check_circle_outline)]),
      const SizedBox(height: 14),
      Row(children: [ring, const SizedBox(width: 14), Expanded(child: Column(children: [
        _timeBox(c, Icons.login, 'First punch in', a?['punch_in_at'] == null ? '— : —' : hhmm(a['punch_in_at'])),
        const SizedBox(height: 8),
        _timeBox(c, Icons.logout, punchedIn ? 'Punch out' : 'Last punch out', punchedIn || a?['punch_out_at'] == null ? '— : —' : hhmm(a['punch_out_at']))]))]),
      if (a?['punch_in_at'] != null) _workSummary(c, a!, muted),
      if (busy && busyText.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(busyText, textAlign: TextAlign.center, style: TextStyle(color: muted, fontSize: 12.5))),
      const SizedBox(height: 12),
      Container(padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9), decoration: BoxDecoration(color: (lastGeo == true ? Brand.ok : lastGeo == false ? Brand.warn : Colors.blueGrey).withValues(alpha: dark ? .18 : .1), borderRadius: BorderRadius.circular(12)),
        child: Row(children: [Icon(lastGeo == true ? Icons.where_to_vote : Icons.location_on_outlined, size: 17, color: lastGeo == true ? Brand.ok : lastGeo == false ? Brand.warn : Colors.blueGrey), const SizedBox(width: 7),
          Expanded(child: Text(gps?['consent'] != true ? 'Location not allowed – it will be asked when you punch' : lastGeo == true ? 'Inside site${today?['site'] != null ? ' · ${today!['site']}' : ''}' : lastGeo == false ? 'Outside site · ${_dist(lastDist)} away${today?['site'] != null ? ' from ${today!['site']}' : ''}' : punchedIn ? 'Location recorded at punch' : 'Your exact location is recorded when you punch',
            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: lastGeo == true ? Brand.ok : lastGeo == false ? Brand.warn : muted)))])),
      if (sessions.length > 1) ...[const SizedBox(height: 12), Text('Punches today (${sessions.length})', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)), const SizedBox(height: 4),
        for (final s in sessions) Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [Container(width: 22, height: 22, alignment: Alignment.center, decoration: BoxDecoration(color: Brand.navy.withValues(alpha: .1), borderRadius: BorderRadius.circular(7)), child: Text('${s['seq']}', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800))), const SizedBox(width: 8),
          Expanded(child: Text('${hhmm(s['in_at'])} → ${s['out_at'] == null ? 'working' : hhmm(s['out_at'])}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600))),
          Text(s['in_within_geofence'] == true ? 'inside' : s['in_within_geofence'] == false ? _dist(s['in_distance_m']) : '', style: TextStyle(fontSize: 11.5, color: muted))]))],
    ])));

    final overCard = shiftOver ? Card(color: Brand.orange.withValues(alpha: dark ? .18 : .08), child: InkWell(borderRadius: BorderRadius.circular(20), onTap: _shiftOverSheet, child: Padding(padding: const EdgeInsets.all(14), child: Row(children: [const IconBox(Icons.alarm_on, Brand.orange), const SizedBox(width: 12),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Shift over – punch out?'), style: TextStyle(fontWeight: FontWeight.w800)), Text(L.t('Tap to punch out, or say you are still working'), style: TextStyle(fontSize: 12, color: muted))])), const Icon(Icons.chevron_right)])))) : null;

    return RefreshIndicator(onRefresh: load, child: ListView(padding: EdgeInsets.zero, children: [
      Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Brand.navy, Brand.navy2, Brand.navy3])),
        padding: EdgeInsets.fromLTRB(18, MediaQuery.of(c).padding.top + 8, 12, 78),
        child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [ClipRRect(borderRadius: BorderRadius.circular(11), child: Container(color: Colors.white, padding: const EdgeInsets.all(4), child: Image.asset('assets/logo.png', width: 30, height: 30))), const SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(Brand.company.toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, letterSpacing: .8, fontSize: 13.5)), Text(Brand.tagline, maxLines: 1, style: const TextStyle(color: Colors.white60, fontSize: 8.5, letterSpacing: 1.4))])),
            IconButton(style: IconButton.styleFrom(backgroundColor: Colors.white.withValues(alpha: .12)), onPressed: () => widget.go(4, 'notifications'), icon: const Icon(Icons.notifications_none, color: Colors.white))]),
          const SizedBox(height: 16),
          Row(children: [GestureDetector(onTap: () => widget.go(4, 'profile'), child: Avatar(name: name, file: Session.I.photo, size: 54)), const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(greet, style: const TextStyle(color: Colors.white70, fontSize: 12.5)),
              Text(name.isEmpty ? '…' : name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w800, letterSpacing: -.3)),
              const SizedBox(height: 4), Wrap(spacing: 6, runSpacing: 4, children: [for (final p in [e?['employee_code'], e?['designation'], e?['site']]) if (p != null && '$p'.isNotEmpty) Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: Colors.white.withValues(alpha: .14), borderRadius: BorderRadius.circular(20)), child: Text('$p', style: const TextStyle(color: Colors.white, fontSize: 10.5)))])]))]),
        ]))),
      Transform.translate(offset: const Offset(0, -60), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final m in (today?['missed_out'] as List? ?? [])) ...[_missedCard(c, Map.from(m)), const SizedBox(height: 12)],
        const FestivalBanner(),
        const TodayCard(),
        punchCard,
        if (overCard != null) ...[const SizedBox(height: 12), overCard],
        const SizedBox(height: 14), Section(L.t('Quick actions')),
        Card(child: Padding(padding: const EdgeInsets.fromLTRB(8, 14, 8, 10), child: AdaptiveGrid(children: [
          tile(Icons.flight_takeoff, L.t('Apply leave'), Brand.orange, () => widget.go(2, 'full_day')), tile(Icons.timer_outlined, L.t('Permission'), Brand.blue, () => widget.go(2, 'hourly')),
          tile(Icons.emergency_outlined, L.t('Emergency'), Brand.err, () => widget.go(2, 'emergency')), tile(Icons.receipt_long, L.t('Add expense'), Brand.ok, () => widget.go(3, 'new')),
          tile(Icons.description_outlined, L.t('Payslips'), Brand.blue, () => widget.go(3, 'payslips')), tile(Icons.laptop_chromebook, L.t('My assets'), Brand.warn, () => widget.go(4, 'assets')),
          tile(Icons.edit_note, L.t('Work log'), Brand.orange, () => widget.go(4, 'worklog')), tile(Icons.edit_calendar, L.t('Correction'), Brand.ok, () => widget.go(1, 'correction')),
          tile(Icons.task_alt, L.t('Tasks'), Brand.navy2, () => Navigator.push(context, MaterialPageRoute(builder: (_) => const TasksPage()))), tile(Icons.fact_check, L.lang.value == 'en' ? 'My work today' : 'आज का काम', Brand.ok, () => Navigator.push(context, MaterialPageRoute(builder: (_) => const MyChecklistsPage()))), tile(Icons.health_and_safety, L.lang.value == 'en' ? 'My insurance' : 'मेरा बीमा', Brand.err, () => Navigator.push(context, MaterialPageRoute(builder: (_) => const MyInsurancePage()))), if (canDo(['construction.manage', 'construction.view'])) tile(Icons.apartment, L.t('Construction'), const Color(0xFF14B8A6), () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ConstructionPage()))),
          if (canDo(['petty.cash'])) tile(Icons.account_balance_wallet_outlined, 'PTKS', Brand.ok, () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PtksPage()))),
          if (canDo(['vastu.compass'])) tile(Icons.explore_outlined, L.t('Vastu Compass'), Brand.orange, () => Navigator.push(context, MaterialPageRoute(builder: (_) => VastuPage(canGrant: canDo(['roles.manage']))))),
          if (isSiteRole) tile(Icons.construction, L.t('Site work'), Brand.warn, () => Navigator.push(context, MaterialPageRoute(builder: (_) => const SiteWorkPage())))]))),
        if (sum != null) ...[const SizedBox(height: 14), Section('${DateFormat('MMMM').format(DateTime.now())} summary', action: 'View all', onAction: () => widget.go(1)),
          Card(child: Padding(padding: const EdgeInsets.all(12), child: Row(children: [stat('${sum['present'] ?? 0}', 'Present', Brand.ok), const SizedBox(width: 8), stat('${sum['late'] ?? 0}', 'Late', Brand.warn), const SizedBox(width: 8), stat('${sum['on_leave'] ?? 0}', 'Leave', Brand.blue), const SizedBox(width: 8), stat('${sum['absent'] ?? 0}', 'Absent', Brand.err)])))],
        for (final x in ann.take(3)) ...[const SizedBox(height: 12), Card(child: Padding(padding: const EdgeInsets.all(14), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [const IconBox(Icons.campaign_outlined, Brand.orange, size: 40), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(x['title'] ?? '', style: const TextStyle(fontWeight: FontWeight.w800)), const SizedBox(height: 2), Text(x['body'] ?? '', style: TextStyle(fontSize: 12.5, color: muted))]))])))],
      ])))),
    ]));
  }
  String _t(dynamic s) { if (s == null) return '--'; final p = '$s'.split(':'); final d = DateTime(2000, 1, 1, int.parse(p[0]), int.parse(p[1])); return DateFormat('hh:mm a').format(d); }
  /// Punch-out was missed (closed automatically at shift end): give the real time – it goes for approval.
  Widget _missedCard(BuildContext c, Map m) {
    final d = DateTime.tryParse('${m['work_date']}'); final day = d == null ? '' : DateFormat('d MMM, EEE').format(d);
    // text on top, button below: the theme makes buttons full width, so a button next to the text squeezed it to one letter per line
    return Card(color: Brand.err.withValues(alpha: .08), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [IconBox(Icons.alarm_off, Brand.err, size: 42), const SizedBox(width: 12),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('$day – ${L.t('punch out missed')}', style: const TextStyle(fontWeight: FontWeight.w800)),
        Text('${L.t('Closed at shift end')} (${m['punch_out_at'] == null ? '' : hhmm(m['punch_out_at'])}). ${L.t('Give the real time, else it may count as half day.')}', style: const TextStyle(fontSize: 12.5))]))]),
      const SizedBox(height: 10),
      FilledButton.icon(icon: const Icon(Icons.schedule), style: FilledButton.styleFrom(backgroundColor: Brand.err, minimumSize: const Size.fromHeight(44)), onPressed: () async {
        final t = await showTimePicker(context: c, initialTime: const TimeOfDay(hour: 19, minute: 0), helpText: L.t('Real punch-out time')); if (t == null || !c.mounted) return;
        final r = await askReason(c, title: L.t('Why was punch out missed?'), hint: L.t('e.g. phone battery dead, forgot'), icon: Icons.alarm_off, chips: [L.t('Forgot'), L.t('Phone battery dead'), L.t('No internet'), L.t('Went to another site')]); if (r == null || r.isEmpty || !c.mounted) return;
        try { await Api.I.post('/me/attendance/missed-out', {'attendance_id': m['id'], 'out_time': '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}', 'reason': r}); if (c.mounted) toast(c, L.t('Sent for approval ✓')); load(); }
        catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
      }, label: Text(L.t('Fill time')))]))); }

  Widget _workSummary(BuildContext c, Map a, Color muted) {
    final ss = List.from(today?['sessions'] ?? []); final ot = (num.tryParse('${a['overtime_minutes'] ?? 0}') ?? 0).toInt(); final early = (num.tryParse('${a['early_minutes'] ?? 0}') ?? 0).toInt();
    final st = '${a['day_status'] ?? ''}'.replaceAll('_', ' ');
    Widget cell(String t, String v, {Color? col}) => Expanded(child: Column(children: [Text(v, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: col)), const SizedBox(height: 2), Text(t, style: TextStyle(fontSize: 11, color: muted))]));
    return Container(margin: const EdgeInsets.only(top: 12), padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6), decoration: BoxDecoration(color: Brand.orange.withValues(alpha: .08), borderRadius: BorderRadius.circular(14), border: Border.all(color: Brand.orange.withValues(alpha: .25))),
      child: Column(children: [
        Row(children: [cell(punchedIn ? 'Worked so far' : 'Total work today', hm(realWorked), col: Brand.orange), cell('Punches', '${ss.length}'),
          if (!punchedIn && ot > 0) cell('Overtime', hm(ot), col: Brand.ok) else if (!punchedIn && early > 0) cell('Left early', hm(early), col: Brand.warn) else cell('Status', st.isEmpty ? (punchedIn ? 'working' : '—') : st)]),
        if (ss.length > 1) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 6, runSpacing: 4, alignment: WrapAlignment.center, children: [for (final x in ss) Text('${hhmm(x['in_at'])}–${x['out_at'] == null ? 'now' : hhmm(x['out_at'])}', style: TextStyle(fontSize: 11.5, color: muted, fontWeight: FontWeight.w600))])),
      ]));
  }

  Widget _timeBox(BuildContext c, IconData i, String l, String v) { final t = Theme.of(c); return Container(width: double.infinity, padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8), decoration: BoxDecoration(border: Border.all(color: t.colorScheme.outline), borderRadius: BorderRadius.circular(14)),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Row(children: [Icon(i, size: 13, color: t.colorScheme.onSurfaceVariant), const SizedBox(width: 5), Text(l, style: TextStyle(fontSize: 11, color: t.colorScheme.onSurfaceVariant))]), Text(v, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16.5))])); }
}
