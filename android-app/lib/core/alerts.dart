import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:path_provider/path_provider.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import 'api.dart';

/// Modules 19–20 on the phone.
///  • reminders for the next 7 days are scheduled locally, so they also work offline
///  • push messages (Firebase) arrive when the server sends a reminder or notification – only if Firebase is configured
///  • the chosen sound plays while the app or the duty-tracking service is running; otherwise Android uses the
///    phone's default notification sound. Android may delay or silence alerts (battery saver, Do Not Disturb) – we report
///    what we can see back to the server's delivery log.
class Alerts {
  Alerts._();
  static final Alerts I = Alerts._();
  final _n = FlutterLocalNotificationsPlugin();
  final _player = AudioPlayer();
  bool _ready = false;
  bool pushEnabled = false;

  static const _channel = AndroidNotificationDetails('sdi_alerts', 'Work alerts',
      channelDescription: 'Attendance reminders, approvals, tasks and announcements', importance: Importance.high, priority: Priority.high);

  /// Firebase options come from the build (--dart-define); without them push is simply off.
  static const _fbApiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const _fbAppId = String.fromEnvironment('FIREBASE_APP_ID');
  static const _fbSender = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const _fbProject = String.fromEnvironment('FIREBASE_PROJECT_ID');
  static bool get firebaseConfigured => _fbApiKey.isNotEmpty && _fbAppId.isNotEmpty && _fbSender.isNotEmpty && _fbProject.isNotEmpty;
  static FirebaseOptions get firebaseOptions => const FirebaseOptions(apiKey: _fbApiKey, appId: _fbAppId, messagingSenderId: _fbSender, projectId: _fbProject);

  Future<void> init() async {
    if (_ready) return;
    tzdata.initializeTimeZones();
    tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
    await _n.initialize(const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
        onDidReceiveNotificationResponse: (r) => _log(r.payload, 'opened'));
    _ready = true;
  }

  /// Android 13+ asks the person; if they refuse we tell the server honestly
  Future<bool> askPermission() async {
    final android = _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    final ok = await android?.requestNotificationsPermission() ?? true;
    if (!ok) await _log(null, 'blocked_by_os', 'Notification permission refused');
    return ok;
  }

  Future<void> show(String title, String body, {int? soundId, String? payload}) async {
    await init();
    await _n.show(DateTime.now().millisecondsSinceEpoch ~/ 1000 % 100000, title, body, const NotificationDetails(android: _channel), payload: payload);
    if (soundId != null) await play(soundId);
  }

  // ---------- sounds (downloaded once, then played offline) ----------
  Future<File> _soundFile(int id) async {
    final dir = await getApplicationSupportDirectory();
    return File('${dir.path}/sounds/$id.audio');
  }

  Future<File?> cacheSound(int id) async {
    final f = await _soundFile(id);
    if (await f.exists()) return f;
    try {
      final b = await Api.I.bytes('/sounds/$id/file');
      await f.parent.create(recursive: true);
      await f.writeAsBytes(b, flush: true);
      return f;
    } catch (_) {
      return null;
    }
  }

  Future<void> play(int id) async {
    try {
      final f = await cacheSound(id);
      if (f != null) await _player.play(DeviceFileSource(f.path));
    } catch (e) {
      await _log(null, 'sound_failed', e.toString());
    }
  }

  // ---------- local schedule (offline fallback) ----------
  /// replaces the local schedule with the server's next-7-days list
  Future<int> syncSchedule() async {
    await init();
    final list = await Api.I.get('/me/reminders/schedule', {'days': '7'}) as List<dynamic>;
    await _n.cancelAll();
    var n = 0;
    for (final r in list.take(60)) {
      final m = Map<String, dynamic>.from(r as Map);
      final at = DateTime.parse(m['at'] as String);
      if (at.isBefore(DateTime.now())) continue;
      if (m['soundId'] != null) await cacheSound(m['soundId'] as int);
      // inexact on purpose: exact alarms need a special permission; a few minutes' delay is possible
      await _n.zonedSchedule(10000 + n, m['title'] as String, m['message'] as String, tz.TZDateTime.from(at, tz.local), const NotificationDetails(android: _channel),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime,
          payload: 'reminder:${m['reminderId']}');
      n++;
    }
    return n;
  }

  // ---------- push (Firebase Cloud Messaging) ----------
  Future<void> initPush() async {
    if (!firebaseConfigured) return;
    try {
      if (Firebase.apps.isEmpty) await Firebase.initializeApp(options: firebaseOptions);
      final fm = FirebaseMessaging.instance;
      await fm.requestPermission();
      final token = await fm.getToken();
      if (token != null) await Api.I.post('/notifications/devices', {'token': token, 'platform': 'android'});
      fm.onTokenRefresh.listen((t) => Api.I.post('/notifications/devices', {'token': t, 'platform': 'android'}));
      FirebaseMessaging.onMessage.listen(handleMessage);
      pushEnabled = true;
    } catch (e) {
      debugPrint('push disabled: $e');
    }
  }

  Future<void> handleMessage(RemoteMessage m) async {
    final d = m.data;
    final sound = int.tryParse('${d['soundId'] ?? ''}');
    final nid = int.tryParse('${d['notificationId'] ?? ''}');
    await show(d['title']?.toString() ?? 'Shree Deshik Infra', d['body']?.toString() ?? '', soundId: sound, payload: nid == null ? null : 'notification:$nid');
    if (d['module'] == 'reminders') await _log('delivery:${d['refId']}', 'shown');
  }

  /// honest delivery log on the server (what the phone actually did)
  Future<void> _log(String? payload, String event, [String? detail]) async {
    try {
      final body = <String, dynamic>{'event': event, if (detail != null) 'detail': detail};
      if (payload != null && payload.startsWith('delivery:')) body['deliveryId'] = int.tryParse(payload.substring(9));
      if (payload != null && payload.startsWith('notification:')) body['notificationId'] = int.tryParse(payload.substring(13));
      await Api.I.post('/me/delivery-log', body);
    } catch (_) {}
  }
}

/// background push handler (must be a top-level function)
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage m) async {
  if (!Alerts.firebaseConfigured) return;
  await Firebase.initializeApp(options: Alerts.firebaseOptions);
  await Alerts.I.init();
  final d = m.data;
  await Alerts.I._n.show(DateTime.now().millisecondsSinceEpoch ~/ 1000 % 100000, d['title']?.toString() ?? 'Shree Deshik Infra', d['body']?.toString() ?? '',
      const NotificationDetails(android: Alerts._channel));
}
