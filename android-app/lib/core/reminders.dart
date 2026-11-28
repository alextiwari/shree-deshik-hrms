import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'api.dart';

/// Schedules today's smart reminders (computed by the server from the employee's shift, leave and attendance).
/// Android may delay or suppress notifications (battery optimisation, Do-Not-Disturb, exact-alarm permission). Not guaranteed.
class Reminders {
  static final _n = FlutterLocalNotificationsPlugin();
  static Future<void> init() async {
    tzdata.initializeTimeZones(); tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
    await _n.initialize(const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')));
    await _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission();
  }
  static Future<void> syncToday() async {
    try {
      final r = await Api.I.get('/me/reminders/today');
      await _n.cancelAll(); var id = 1;
      for (final p in (r['plan'] as List)) {
        if (p['status'] != 'scheduled') continue;
        final at = tz.TZDateTime.from(DateTime.parse(p['scheduled_for']).toLocal(), tz.local);
        if (at.isBefore(tz.TZDateTime.now(tz.local))) continue;
        final key = p['event_key'] as String;
        await _n.zonedSchedule(id++, _title(key), 'Shree Deshik Infra', at,
          NotificationDetails(android: AndroidNotificationDetails('reminders_$key', _title(key), importance: Importance.high, priority: Priority.high)),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime);
      }
    } catch (_) {}
  }
  static String _title(String k) => const {'attendance_reminder': 'Time to mark attendance', 'late_alert': 'You have not punched in yet', 'duty_ending': 'Your duty ends soon – remember to punch out', 'break_alert': 'Break reminder'}[k] ?? k.replaceAll('_', ' ');
  static Future<void> show(String title, String body) => _n.show(DateTime.now().millisecond, title, body, const NotificationDetails(android: AndroidNotificationDetails('general', 'General', importance: Importance.defaultImportance)));
}
