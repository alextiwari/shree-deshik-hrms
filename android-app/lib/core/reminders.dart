import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'api.dart';

/// Notifications:
///  • daily smart reminders computed by the server (attendance, late, duty ending, break)
///  • PUNCH-OUT ALARM: rings at shift end and keeps ringing (insistent, alarm sound, full-screen) until the employee
///    punches out or opens the app. "Still working" snoozes it; it then rings again every hour (Super Admin setting).
/// Android can still delay alarms if the user blocks exact alarms / notifications or uses aggressive battery saving.
class Reminders {
  static final _n = FlutterLocalNotificationsPlugin();
  /// Set when the user taps an alarm action; the Home screen reads and clears it.
  static final pendingAction = ValueNotifier<String?>(null);
  static const alarmBase = 9000; static const alarmCount = 8;

  static Future<void> init() async {
    tzdata.initializeTimeZones(); tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
    await _n.initialize(const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
      onDidReceiveNotificationResponse: (r) => _onTap(r.actionId, r.payload));
    final launch = await _n.getNotificationAppLaunchDetails();
    if (launch?.didNotificationLaunchApp == true) _onTap(launch!.notificationResponse?.actionId, launch.notificationResponse?.payload);
    final android = _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
    await android?.requestExactAlarmsPermission();
    await android?.requestFullScreenIntentPermission();
    try { await android?.deleteNotificationChannel('punch_out_alarm_v1'); } catch (_) {}
  }

  /// "Test alarm" button: rings the real punch-out alarm in 5 seconds so the employee can check volume / permissions.
  static Future<void> testAlarm() async {
    final at = tz.TZDateTime.now(tz.local).add(const Duration(seconds: 5));
    await _n.zonedSchedule(alarmBase + alarmCount, 'Test alarm – SDI HRMS', 'Alarm is working ✓  Tap to stop.', at, NotificationDetails(android: _alarm),
      androidScheduleMode: AndroidScheduleMode.alarmClock, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'test_alarm');
  }

  static void _onTap(String? action, String? payload) {
    if (payload == 'test_alarm') { stopAlarmSound(); return; }
    if (payload == 'punch_out_alarm' || action == 'punch_out' || action == 'still_working') {
      stopAlarmSound();
      pendingAction.value = action == 'still_working' ? 'still_working' : 'open_punch_out';
    }
  }

  static Future<void> syncToday() async {
    try {
      final r = await Api.I.get('/me/reminders/today');
      for (final p in await _n.pendingNotificationRequests()) { if (p.id < alarmBase) await _n.cancel(p.id); }
      var id = 1;
      for (final p in (r['plan'] as List)) {
        if (p['status'] != 'scheduled') continue;
        final key = p['event_key'] as String; if (key == 'duty_ending') continue; // handled by the punch-out alarm
        final at = tz.TZDateTime.from(DateTime.parse(p['scheduled_for']).toLocal(), tz.local);
        if (at.isBefore(tz.TZDateTime.now(tz.local))) continue;
        await _n.zonedSchedule(id++, _title(key), 'SDI HRMS', at,
          NotificationDetails(android: AndroidNotificationDetails('reminders_$key', _title(key), importance: Importance.high, priority: Priority.high)),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime);
      }
    } catch (_) {}
  }

  // v2 channel: the alarm tone ships inside the app (res/raw/sdi_alarm.wav). The v1 channel pointed at the phone's
  // alarm-tone setting, which several phones (Vivo, Oppo, Xiaomi, some Samsung) block for apps -> the alarm was silent.
  static AndroidNotificationDetails get _alarm => AndroidNotificationDetails('punch_out_alarm_v2', 'Punch-out alarm',
    channelDescription: 'Rings at the end of your shift until you punch out', importance: Importance.max, priority: Priority.max,
    category: AndroidNotificationCategory.alarm, fullScreenIntent: true, audioAttributesUsage: AudioAttributesUsage.alarm,
    sound: const RawResourceAndroidNotificationSound('sdi_alarm'), playSound: true, enableVibration: true,
    vibrationPattern: Int64List.fromList([0, 800, 400, 800, 400, 800]), additionalFlags: Int32List.fromList(<int>[4]), // FLAG_INSISTENT: keeps ringing
    ongoing: true, autoCancel: false, visibility: NotificationVisibility.public, ticker: 'Punch out',
    actions: const [AndroidNotificationAction('punch_out', 'Punch out now', showsUserInterface: true, cancelNotification: true),
      AndroidNotificationAction('still_working', 'Still working', showsUserInterface: true, cancelNotification: true)]);

  /// Schedule the shift-end alarm and hourly repeats. Call after punch-in and whenever the app opens while punched in.
  static Future<void> schedulePunchOutAlarms(DateTime firstRing, {int everyMinutes = 60}) async { try { await _schedule(firstRing, everyMinutes); } catch (e) { debugPrint('alarm scheduling failed: $e'); } }
  static Future<void> _schedule(DateTime firstRing, int everyMinutes) async {
    await cancelPunchOutAlarms();
    final now = DateTime.now();
    var t = firstRing; if (t.isBefore(now)) { final passed = now.difference(t).inMinutes ~/ everyMinutes + 1; t = t.add(Duration(minutes: passed * everyMinutes)); }
    for (var i = 0; i < alarmCount; i++) {
      final at = tz.TZDateTime.from(t.add(Duration(minutes: i * everyMinutes)), tz.local);
      await _n.zonedSchedule(alarmBase + i, i == 0 && !firstRing.isBefore(now) ? 'Shift over – please punch out' : 'Still at work? Punch out or tell us why',
        'Tap “Punch out now”, or “Still working” if you are still on duty.', at, NotificationDetails(android: _alarm),
        androidScheduleMode: AndroidScheduleMode.alarmClock, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'punch_out_alarm');
    }
  }
  static Future<void> cancelPunchOutAlarms() async { try { for (var i = 0; i < alarmCount; i++) { await _n.cancel(alarmBase + i); } } catch (_) {} }
  /// Opening the app silences the ringing alarm (it is cancelled; the next hourly one stays scheduled).
  static Future<void> stopAlarmSound() async { try { await _stop(); } catch (_) {} }
  static Future<void> _stop() async {
    final active = await _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.getActiveNotifications() ?? [];
    for (final a in active) { if (a.id != null && a.id! >= alarmBase && a.id! <= alarmBase + alarmCount) await _n.cancel(a.id!); }
  }

  static String _title(String k) => const {'attendance_reminder': 'Time to mark attendance', 'late_alert': 'You have not punched in yet', 'break_alert': 'Break reminder'}[k] ?? k.replaceAll('_', ' ');
  static Future<void> show(String title, String body) => _n.show(DateTime.now().millisecond, title, body, const NotificationDetails(android: AndroidNotificationDetails('general', 'General', importance: Importance.defaultImportance)));
}
