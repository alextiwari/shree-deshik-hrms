// Renders the real app screens with sample data and saves PNG screenshots (test/goldens/*.png).
// CI: flutter test --update-goldens test/screens_test.dart
import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sdi_employee/core/api.dart';
import 'package:sdi_employee/core/session.dart';
import 'package:sdi_employee/core/theme.dart';
import 'package:sdi_employee/screens/login.dart';
import 'package:sdi_employee/screens/onboarding.dart';
import 'package:sdi_employee/screens/shell.dart';

String iso(DateTime d) => d.toUtc().toIso8601String();

Future<void> loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '';
  final dir = Directory('$root/bin/cache/artifacts/material_fonts');
  Future<void> fam(String name, List<String> files) async { final l = FontLoader(name); for (final f in files) { final file = File('${dir.path}/$f'); if (file.existsSync()) l.addFont(Future.value(ByteData.view(file.readAsBytesSync().buffer))); } await l.load(); }
  await fam('Roboto', ['Roboto-Regular.ttf', 'Roboto-Medium.ttf', 'Roboto-Bold.ttf', 'Roboto-Black.ttf']);
  await fam('MaterialIcons', ['MaterialIcons-Regular.otf']);
  final dev = File('test/fonts/NotoSansDevanagari.ttf'); if (dev.existsSync()) { final l = FontLoader('NotoSansDevanagari'); l.addFont(Future.value(ByteData.view(dev.readAsBytesSync().buffer))); await l.load(); }
}

http.Client mockServer() {
  final now = DateTime.now(); final today = DateTime(now.year, now.month, now.day);
  final firstIn = today.add(const Duration(hours: 9, minutes: 24)); final out1 = today.add(const Duration(hours: 13, minutes: 2)); final in2 = today.add(const Duration(hours: 13, minutes: 41));
  final period = '${now.year}-${now.month.toString().padLeft(2, '0')}';
  final days = <Map>[]; for (var d = 1; d <= now.day; d++) { final dt = DateTime(now.year, now.month, d); final ds = '$period-${d.toString().padLeft(2, '0')}'; final wo = dt.weekday == DateTime.sunday;
    days.add({'date': ds, 'status': wo ? 'weekly_off' : d == 11 ? 'on_leave' : d == now.day ? 'present' : 'present', 'late_minutes': (d == 6 || d == 19) ? 18 : 0, 'worked_minutes': wo ? 0 : 545, 'overtime_minutes': d == 12 ? 60 : 0,
      'punch_in_at': wo || d == 11 ? null : iso(dt.add(const Duration(hours: 9, minutes: 21))), 'punch_out_at': wo || d == 11 || d == now.day ? null : iso(dt.add(const Duration(hours: 18, minutes: 42))), 'notes': []}); }
  final routes = <String, dynamic>{
    '/auth/me': {'user_id': 7, 'email': 'ajay@sdi.com', 'role': 'employee', 'permissions': [], 'must_change_password': false, 'employee': {'id': 4, 'employee_code': 'SDI-0004', 'first_name': 'Ajay', 'last_name': 'Moriya', 'designation': 'Site Engineer', 'site': 'Ayodhya Villa', 'photo_file_id': null, 'gps_consent_at': iso(today), 'gps_consent_revoked_at': null}},
    '/me/attendance/today': {'date': '$period-${now.day.toString().padLeft(2, '0')}', 'punched_in': true, 'attendance': {'id': 1, 'punch_in_at': iso(firstIn), 'punch_out_at': null, 'late_minutes': 0},
      'sessions': [{'id': 1, 'seq': 1, 'in_at': iso(firstIn), 'out_at': iso(out1), 'in_within_geofence': true, 'in_distance_m': 12}, {'id': 2, 'seq': 2, 'in_at': iso(in2), 'out_at': null, 'in_within_geofence': true, 'in_distance_m': 8}],
      'open_session': {'id': 2, 'seq': 2, 'in_at': iso(in2), 'in_within_geofence': true, 'in_distance_m': 8}, 'worked_closed_minutes': 218, 'declarations': [],
      'reminder': {'enabled': true, 'repeat_every_minutes': 60, 'ask_reason_after_minutes': 30, 'min_accuracy_m': 50}, 'selfie_required': false, 'site': 'Ayodhya Villa',
      'gps': {'consent': true, 'session_active': false}, 'shift': {'name': 'General', 'start': '09:30:00', 'end': '18:30:00'}},
    '/me/announcements': [{'title': 'Site safety meeting', 'body': 'Tomorrow 9:00 AM at Ayodhya Villa site office. Helmet compulsory.'}],
    '/me/audio': {'library': [], 'events': [], 'note': ''},
    '/me/attendance?period=$period': {'summary': {'present': 21, 'late': 2, 'on_leave': 1, 'absent': 0, 'overtime_minutes': 240}, 'days': days},
    '/me/reminders/today': {'plan': []},
    '/me/leave/balances': [{'leave_type_id': 1, 'name': 'Casual leave', 'code': 'CL', 'available': 8, 'allocated': 12, 'is_paid': true}, {'leave_type_id': 2, 'name': 'Sick leave', 'code': 'SL', 'available': 5, 'allocated': 6, 'is_paid': true}, {'leave_type_id': 3, 'name': 'Earned leave', 'code': 'EL', 'available': 11, 'allocated': 15, 'is_paid': true}],
    '/me/leave': [{'id': 1, 'request_kind': 'full_day', 'type_name': 'Casual leave', 'from_date': '2026-12-04', 'to_date': '2026-12-05', 'reason': 'Family function', 'status': 'pending'}, {'id': 2, 'request_kind': 'hourly', 'hours': 2, 'from_date': '2026-11-24', 'to_date': '2026-11-24', 'reason': 'Bank work', 'status': 'approved'}, {'id': 3, 'request_kind': 'full_day', 'type_name': 'Sick leave', 'from_date': '2026-11-11', 'to_date': '2026-11-11', 'reason': 'Fever', 'status': 'approved'}, {'id': 4, 'request_kind': 'full_day', 'type_name': 'Casual leave', 'from_date': '2026-10-02', 'to_date': '2026-10-02', 'reason': 'Personal', 'status': 'rejected'}],
    '/me/expenses/summary': {'submitted': 2510, 'approved': 1660, 'paid': 6320, 'payable': 850},
    '/me/expenses': [{'id': 1, 'purpose': 'Fuel – site visit', 'claim_no': 'EXP-0012', 'expense_date': '2026-11-28', 'attachments': 1, 'submitted_amount': 850, 'status': 'submitted'}, {'id': 2, 'purpose': 'Cement samples', 'claim_no': 'EXP-0009', 'expense_date': '2026-11-22', 'attachments': 2, 'submitted_amount': 1240, 'status': 'approved'}, {'id': 3, 'purpose': 'Travel – Surat', 'claim_no': 'EXP-0004', 'expense_date': '2026-11-15', 'attachments': 1, 'submitted_amount': 420, 'status': 'paid'}],
    '/me/payslips': [{'id': 9, 'period': '2026-10', 'gross': 33000, 'net': 28450}],
    '/public/branding': {'company_name': 'Shree Deshik Infra', 'tagline': 'YOUR FUTURE, OUR FOUNDATION'},
  };
  return MockClient((req) async {
    final key = req.url.path.replaceFirst('/api', '') + (req.url.query.isEmpty ? '' : '?${req.url.query}');
    final body = routes[key] ?? routes[req.url.path.replaceFirst('/api', '')];
    return http.Response(jsonEncode(body ?? {}), body == null ? 404 : 200, headers: {'content-type': 'application/json; charset=utf-8'});
  });
}

Future<void> shot(WidgetTester t, Widget home, String name, {Brightness br = Brightness.light, Future<void> Function()? then}) async {
  await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: Brand.theme(Brightness.light), darkTheme: Brand.theme(Brightness.dark), themeMode: br == Brightness.dark ? ThemeMode.dark : ThemeMode.light, home: home));
  await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); });
  for (final e in find.byType(Image).evaluate()) { final w = e.widget as Image; await t.runAsync(() => precacheImage(w.image, e)); }
  await t.pump(const Duration(milliseconds: 500)); await t.pump(const Duration(milliseconds: 500));
  if (then != null) { await then(); await t.pump(const Duration(milliseconds: 600)); await t.pump(const Duration(milliseconds: 600)); }
  await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/$name.png'));
  await t.pumpWidget(const SizedBox()); await t.pump(const Duration(seconds: 1));
}

void main() {
  setUpAll(() async { TestWidgetsFlutterBinding.ensureInitialized(); await loadFonts(); Api.I.client = mockServer(); Api.I.token = 't'; });
  for (final size in [const Size(390, 844), const Size(360, 740)]) {
    final tag = size.width == 360 ? '_small' : '';
    testWidgets('screens $tag', (t) async {
      t.view.physicalSize = size * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
      Session.I..name = null..code = null;
      await shot(t, const LoginScreen(), '1_login_first$tag');
      Session.I..name = 'Ajay Moriya'..code = 'SDI-0004'..designation = 'Site Engineer'..login = 'SDI-0004'..fakeDevice();
      await shot(t, const LoginScreen(), '2_login_returning$tag');
      await shot(t, const Onboarding(me: {'must_change_password': true, 'employee': {'photo_file_id': 'x', 'gps_consent_at': 'x'}}, password: 'x'), '3_first_login_password$tag');
      await shot(t, const Shell(), '4_home$tag');
      if (tag.isEmpty) {
        await shot(t, const Shell(), '5_home_dark', br: Brightness.dark);
        for (final (i, n) in [(1, '6_attendance'), (2, '7_leave'), (3, '8_money'), (4, '9_me')]) {
          await shot(t, const Shell(), n, then: () async { await t.tap(find.byType(NavigationDestination).at(i)); await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); });
        }
      }
    });
  }
  testWidgets('tablet', (t) async {
    t.view.physicalSize = const Size(800, 1280) * 2; t.view.devicePixelRatio = 2; addTearDown(t.view.reset);
    await shot(t, const Shell(), '10_home_tablet');
  });
}
