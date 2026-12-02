import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'api.dart';
import 'lang.dart';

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
    for (final ch in ['punch_out_alarm_v1', 'punch_out_alarm_v2', 'reminders_attendance_reminder', 'reminders_late_alert', 'reminders_break_alert', 'reminders_missing_attendance']) { try { await android?.deleteNotificationChannel(ch); } catch (_) {} }
  }

  /// "Test alarm" button: rings the real punch-out alarm in 5 seconds so the employee can check volume / permissions.
  static Future<void> testAlarm() async {
    final at = tz.TZDateTime.now(tz.local).add(const Duration(seconds: 5));
    await _n.zonedSchedule(alarmBase + alarmCount, 'Test alarm – SDI HRMS', 'Alarm is working ✓  Tap to stop.', at, NotificationDetails(android: _alarm),
      androidScheduleMode: AndroidScheduleMode.alarmClock, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'test_alarm');
  }

  static void _onTap(String? action, String? payload) {
    if (payload == 'test_alarm') { stopAlarmSound(); return; }
    if (payload == 'punch_in_alarm' || action == 'punch_in' || action == 'dismiss_in') {
      stopAlarmSound(); if (action != 'dismiss_in') pendingAction.value = 'open_punch_in'; return;
    }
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
        final key = p['event_key'] as String; if (key == 'duty_ending' || key == 'attendance_reminder' || key == 'late_alert') continue; // handled by the attendance / punch-out alarms
        final at = tz.TZDateTime.from(DateTime.parse(p['scheduled_for']).toLocal(), tz.local);
        if (at.isBefore(tz.TZDateTime.now(tz.local))) continue;
        await _n.zonedSchedule(id++, _title(key), 'SDI HRMS', at,
          NotificationDetails(android: tone(key, _title(key))),
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime);
      }
    } catch (_) {}
  }

  // v2 channel: the alarm tone ships inside the app (res/raw/sdi_alarm.wav). The v1 channel pointed at the phone's
  // alarm-tone setting, which several phones (Vivo, Oppo, Xiaomi, some Samsung) block for apps -> the alarm was silent.
  static AndroidNotificationDetails get _alarm => AndroidNotificationDetails('punch_out_alarm_v3', 'Punch-out alarm',
    channelDescription: 'Rings at the end of your shift until you punch out', importance: Importance.max, priority: Priority.max,
    category: AndroidNotificationCategory.alarm, fullScreenIntent: true, audioAttributesUsage: AudioAttributesUsage.alarm,
    sound: const RawResourceAndroidNotificationSound('sdi_alarm'), playSound: true, enableVibration: true,
    vibrationPattern: Int64List.fromList([0, 800, 400, 800, 400, 800]), additionalFlags: Int32List.fromList(<int>[4]), // FLAG_INSISTENT: keeps ringing
    ongoing: true, autoCancel: false, visibility: NotificationVisibility.public, ticker: 'Punch out',
    actions: [AndroidNotificationAction('punch_out', L.t('Punch out now'), showsUserInterface: true, cancelNotification: true),
      AndroidNotificationAction('still_working', L.t('Still working'), showsUserInterface: true, cancelNotification: true)]);

  /// Schedule the shift-end alarm and hourly repeats. Call after punch-in and whenever the app opens while punched in.
  static Future<void> schedulePunchOutAlarms(DateTime firstRing, {int everyMinutes = 60}) async { try { await _schedule(firstRing, everyMinutes); } catch (e) { debugPrint('alarm scheduling failed: $e'); } }
  static Future<void> _schedule(DateTime firstRing, int everyMinutes) async {
    await cancelPunchOutAlarms();
    final now = DateTime.now();
    var t = firstRing; if (t.isBefore(now)) { final passed = now.difference(t).inMinutes ~/ everyMinutes + 1; t = t.add(Duration(minutes: passed * everyMinutes)); }
    for (var i = 0; i < alarmCount; i++) {
      final at = tz.TZDateTime.from(t.add(Duration(minutes: i * everyMinutes)), tz.local);
      final first = i == 0 && !firstRing.isBefore(now); final l = L.lang.value;
      await _n.zonedSchedule(alarmBase + i, l == 'en' ? (first ? '🔔 Shift over – please punch out' : 'Still at work? Punch out, or give the overtime reason') : l == 'gu' ? (first ? '🔔 સમય પૂરો – punch out કરો' : 'હજુ કામ પર છો? Punch out કરો અથવા overtime નું કારણ આપો') : (first ? '🔔 आपका समय पूरा हो गया – punch out करें' : 'अभी भी काम पर हैं? Punch out करें या overtime का कारण बताएँ'),
        l == 'en' ? 'Overtime counts only if you give a reason (tap “Still working”).' : l == 'gu' ? 'કારણ આપશો તો જ overtime ગણાશે (“Still working” દબાવો).' : 'कारण बताने पर ही overtime गिना जाएगा (“Still working” दबाएँ)।', at, NotificationDetails(android: _alarm),
        androidScheduleMode: AndroidScheduleMode.alarmClock, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'punch_out_alarm');
    }
  }
  static Future<void> cancelPunchOutAlarms() async { try { for (var i = 0; i < alarmCount; i++) { await _n.cancel(alarmBase + i); } } catch (_) {} }
  /// Opening the app silences the ringing alarm (it is cancelled; the next hourly one stays scheduled).
  static Future<void> stopAlarmSound() async { try { await _stop(); } catch (_) {} }
  static Future<void> _stop() async {
    final active = await _n.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.getActiveNotifications() ?? [];
    for (final a in active) { if (a.id != null && ((a.id! >= alarmBase && a.id! <= alarmBase + alarmCount) || (a.id! >= inBase && a.id! < inBase + 100 && a.id! % 2 == 1))) await _n.cancel(a.id!); }
  }

  // ---------- Every event has its own sound (tones ship inside the app: res/raw/tone_<event>.wav) ----------
  static const _toneEvents = {'good_morning', 'good_afternoon', 'attendance_success', 'checkout_thanks', 'attendance_reminder', 'late_alert', 'missing_attendance', 'break_alert', 'duty_ending', 'custom_ringtone', 'announcement'};
  static AndroidNotificationDetails tone(String key, String name, {Importance imp = Importance.high}) => _toneEvents.contains(key)
    ? AndroidNotificationDetails('sdi_${key}_v4', name, importance: imp, priority: Priority.high, sound: RawResourceAndroidNotificationSound('tone_$key'), playSound: true, enableVibration: true, vibrationPattern: Int64List.fromList([0, 350, 200, 350]))
    : AndroidNotificationDetails('reminders_${key}_v2', name, importance: imp, priority: Priority.high, enableVibration: true, vibrationPattern: Int64List.fromList([0, 350, 200, 350]));

  // ---------- Attendance alarms: 10 min before shift start (reminder) and at shift start (rings until punch-in or dismiss) ----------
  static const inBase = 8000; // even ids = "time is near" reminder, odd ids = ringing alarm; 2 per day, up to 14 days
  static AndroidNotificationDetails get _inAlarm => AndroidNotificationDetails('punch_in_alarm_v1', 'Punch-in alarm',
    channelDescription: 'Rings at your shift start until you punch in', importance: Importance.max, priority: Priority.max,
    category: AndroidNotificationCategory.alarm, fullScreenIntent: true, audioAttributesUsage: AudioAttributesUsage.alarm,
    sound: const RawResourceAndroidNotificationSound('alarm_punch_in'), playSound: true, enableVibration: true,
    vibrationPattern: Int64List.fromList([0, 600, 300, 600, 300, 600]), additionalFlags: Int32List.fromList(<int>[4]), // FLAG_INSISTENT
    ongoing: true, autoCancel: false, visibility: NotificationVisibility.public, ticker: 'Punch in',
    actions: [AndroidNotificationAction('punch_in', L.t('Punch in now'), showsUserInterface: true, cancelNotification: true), AndroidNotificationAction('dismiss_in', L.t('Dismiss'), cancelNotification: true)]);
  static String _msg(String k) {
    final l = L.lang.value;
    const m = {
      'pre': {'hi': ['⏰ Attendance का समय होने वाला है', 'आपकी shift {t} बजे शुरू होगी – समय पर attendance दें।'], 'en': ['⏰ Attendance time is near', 'Your shift starts at {t} – please mark attendance on time.'], 'gu': ['⏰ હાજરીનો સમય થવા આવ્યો', 'તમારી shift {t} વાગ્યે શરૂ થશે – સમયસર હાજરી આપો.']},
      'now': {'hi': ['🔔 आपका attendance का समय हो गया है', 'कृपया अभी attendance (punch in) दें।'], 'en': ['🔔 It is attendance time', 'Please mark your attendance (punch in) now.'], 'gu': ['🔔 હાજરીનો સમય થઈ ગયો છે', 'કૃપા કરીને હમણાં હાજરી (punch in) આપો.']},
    };
    return (m[k]![l] ?? m[k]!['hi']!).join('|');
  }
  /// days: from GET /me/attendance/schedule. Call after login / app open, and after punch-in (to drop today's).
  static Future<void> scheduleAttendance(List days, int preMinutes, {bool punchedInToday = false}) async {
    try {
      for (var i = 0; i < 28; i++) { await _n.cancel(inBase + i); }
      final now = DateTime.now(); var slot = 0;
      for (final d in days) {
        if (slot >= 14) break; final idx = slot++;
        if (d['working'] != true || d['start'] == null) continue;
        final date = DateTime.parse(d['date']); final st = (d['start'] as String).split(':');
        final start = DateTime(date.year, date.month, date.day, int.parse(st[0]), int.parse(st[1]));
        final isToday = date.year == now.year && date.month == now.month && date.day == now.day;
        if (isToday && punchedInToday) continue;
        final t = '${st[0]}:${st[1]}';
        final pre = start.subtract(Duration(minutes: preMinutes));
        if (pre.isAfter(now)) {
          final m = _msg('pre').split('|');
          await _n.zonedSchedule(inBase + idx * 2, m[0], m[1].replaceAll('{t}', t), tz.TZDateTime.from(pre, tz.local), NotificationDetails(android: tone('attendance_reminder', L.t('Attendance reminder'), imp: Importance.max)),
            androidScheduleMode: AndroidScheduleMode.exactAllowWhileIdle, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'attendance_pre');
        }
        if (start.isAfter(now)) {
          final m = _msg('now').split('|');
          await _n.zonedSchedule(inBase + idx * 2 + 1, m[0], m[1], tz.TZDateTime.from(start, tz.local), NotificationDetails(android: _inAlarm),
            androidScheduleMode: AndroidScheduleMode.alarmClock, uiLocalNotificationDateInterpretation: UILocalNotificationDateInterpretation.absoluteTime, payload: 'punch_in_alarm');
        }
      }
    } catch (e) { debugPrint('attendance alarms failed: $e'); }
  }
  /// After punch-in: stop the ringing alarm and drop today's (slot 0) reminders.
  static Future<void> cancelTodayAttendance() async { try { await _n.cancel(inBase); await _n.cancel(inBase + 1); await _stop(); } catch (_) {} }

  static String _title(String k) => L.t(const {'attendance_reminder': 'Time to mark attendance', 'late_alert': 'You have not punched in yet', 'break_alert': 'Break reminder', 'missing_attendance': 'Attendance missing'}[k] ?? k.replaceAll('_', ' '));
  static Future<void> show(String title, String body) => _n.show(DateTime.now().millisecond, title, body, const NotificationDetails(android: AndroidNotificationDetails('general', 'General', importance: Importance.defaultImportance)));
}
