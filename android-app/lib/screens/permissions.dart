import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/lang.dart';
import '../core/theme.dart';

/// First open after install: ask every permission the app needs, in one place, with a short reason for each.
class Perms {
  static const _store = FlutterSecureStorage(); static const _key = 'perm_setup_v1';
  static bool done = false;
  static Future<void> load() async { done = await _store.read(key: _key) == '1'; }
  static Future<void> finish() async { done = true; await _store.write(key: _key, value: '1'); }
}

class PermissionsPage extends StatefulWidget { final Widget? next; const PermissionsPage({super.key, this.next}); @override State<PermissionsPage> createState() => _PState(); }
class _PState extends State<PermissionsPage> with WidgetsBindingObserver {
  final Map<String, bool> ok = {}; bool busy = false;
  late final items = <(String, IconData, String, String)>[
    ('loc', Icons.location_on, 'Location', 'Punch in / out और site पर हाज़िरी के लिए'),
    ('always', Icons.my_location, 'Location – हर समय (Allow all the time)', 'काम के समय GPS track के लिए (सिर्फ़ punch-in से punch-out तक)'),
    ('notif', Icons.notifications_active, 'Notifications', 'Task, approval, meeting और alarm के लिए'),
    ('alarm', Icons.alarm, 'Alarm', 'Punch-out याद दिलाने वाला alarm'),
    ('camera', Icons.camera_alt, 'Camera', 'Selfie punch, site photo, bill photo'),
    ('mic', Icons.mic, 'Microphone', 'बोलकर लिखना और Shree से बात'),
    ('battery', Icons.battery_charging_full, 'Battery – no restriction', 'App बंद होने पर भी alarm और GPS चलें'),
  ];
  @override void initState() { super.initState(); WidgetsBinding.instance.addObserver(this); refresh(); }
  @override void dispose() { WidgetsBinding.instance.removeObserver(this); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState s) { if (s == AppLifecycleState.resumed) refresh(); }

  Future<void> refresh() async {
    final lp = await Geolocator.checkPermission();
    final m = <String, bool>{
      'loc': lp == LocationPermission.whileInUse || lp == LocationPermission.always, 'always': lp == LocationPermission.always,
      'notif': await Permission.notification.isGranted, 'alarm': await Permission.scheduleExactAlarm.isGranted,
      'camera': await Permission.camera.isGranted, 'mic': await Permission.microphone.isGranted, 'battery': await Permission.ignoreBatteryOptimizations.isGranted };
    if (mounted) setState(() => ok..clear()..addAll(m));
  }
  Future<void> ask(String k) async {
    try {
      switch (k) {
        case 'loc': await Geolocator.requestPermission(); break;
        case 'always': var p = await Geolocator.checkPermission(); if (p == LocationPermission.denied) p = await Geolocator.requestPermission(); if (p == LocationPermission.whileInUse) { final r = await Permission.locationAlways.request(); if (!r.isGranted) await Geolocator.openAppSettings(); } break;
        case 'notif': final a = FlutterLocalNotificationsPlugin().resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>(); await a?.requestNotificationsPermission(); await a?.requestFullScreenIntentPermission(); break;
        case 'alarm': await Permission.scheduleExactAlarm.request(); break;
        case 'camera': await Permission.camera.request(); break;
        case 'mic': await Permission.microphone.request(); break;
        case 'battery': await Permission.ignoreBatteryOptimizations.request(); break;
      }
    } catch (_) {}
    await refresh();
  }
  Future<void> all() async {
    setState(() => busy = true);
    for (final i in items) { if (ok[i.$1] != true) await ask(i.$1); }
    if (mounted) setState(() => busy = false);
  }
  Future<void> go() async { await Perms.finish(); if (!mounted) return; if (widget.next == null) { Navigator.pop(context); } else { Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => widget.next!)); } }

  @override Widget build(BuildContext c) {
    final allOk = items.every((i) => ok[i.$1] == true);
    return Scaffold(appBar: widget.next == null ? AppBar(title: Text(L.t('Permissions'))) : null, body: SafeArea(child: ListView(padding: const EdgeInsets.fromLTRB(18, 24, 18, 18), children: [
      const Icon(Icons.verified_user, size: 54, color: Brand.orange), const SizedBox(height: 10),
      Text(L.t('App के लिए ज़रूरी permissions'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
      const SizedBox(height: 6), Text(L.t('एक बार "सब Allow करें" दबाएँ – हर popup में Allow चुनें।'), textAlign: TextAlign.center),
      const SizedBox(height: 16),
      for (final i in items) Card(child: ListTile(leading: Icon(i.$2, color: ok[i.$1] == true ? Brand.ok : Brand.orange), title: Text(L.t(i.$3), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(L.t(i.$4)),
        trailing: ok[i.$1] == true ? const Icon(Icons.check_circle, color: Brand.ok) : SizedBox(width: 84, height: 38, child: OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(70, 38), maximumSize: const Size(84, 38), padding: EdgeInsets.zero), onPressed: () => ask(i.$1), child: Text(L.t('Allow')))))),
      const SizedBox(height: 14),
      if (!allOk) FilledButton.icon(onPressed: busy ? null : all, icon: const Icon(Icons.done_all), label: Text(L.t('सब Allow करें'))),
      const SizedBox(height: 8),
      allOk ? FilledButton(onPressed: go, child: Text(L.t('आगे बढ़ें'))) : TextButton(onPressed: go, child: Text(L.t('बाद में'))),
      if (!allOk) Padding(padding: const EdgeInsets.only(top: 6), child: Text(L.t('कोई permission रह जाए तो बाद में More → Permissions से दे सकते हैं।'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12))),
    ])));
  }
}
