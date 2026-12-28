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
import 'package:sdi_employee/screens/common.dart';
import 'package:sdi_employee/screens/shell.dart';
import 'package:sdi_employee/screens/admin.dart';
import 'package:sdi_employee/screens/office_web.dart';
import 'package:sdi_employee/screens/crm.dart';
import 'package:sdi_employee/screens/vastu.dart';

class MaterialsPageHost extends StatelessWidget { const MaterialsPageHost({super.key}); @override Widget build(BuildContext c) => const MaterialsPage(canWrite: true); }
class PeopleListHost extends StatelessWidget { PeopleListHost({super.key}); @override Widget build(BuildContext c) => const DashboardCardsHost(); }
class DashboardCardsHost extends StatelessWidget { const DashboardCardsHost({super.key}); @override Widget build(BuildContext c) => Scaffold(body: Loader<List>(load: () async => List.from(await Api.I.get('/attendance/daily')), builder: (c, d, _) => PeopleList(title: 'Present today', rows: d.cast<Map>().where((r) => r['punch_in_at'] != null).toList()))); }

String iso(DateTime d) => d.toUtc().toIso8601String();
List mePerms = []; String meRole = 'employee';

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
    '/me/leave/dashboard': {'year': 2026, 'counts': {'pending': 1, 'approved': 2, 'rejected': 1, 'cancelled': 0, 'days_availed': 3}, 'lwp_days': 0, 'unauthorized_open': 0, 'balances': [
      {'leave_type_id': 1, 'name': 'Casual Leave', 'code': 'CL', 'available': 5, 'allocated': 7, 'used': 2, 'pending': 2, 'deducts_balance': true, 'credit_mode': 'annual_fixed', 'is_paid': true},
      {'leave_type_id': 2, 'name': 'Sick / Medical Leave', 'code': 'SL', 'available': 6, 'allocated': 7, 'used': 1, 'pending': 0, 'deducts_balance': true, 'credit_mode': 'annual_fixed', 'is_paid': true},
      {'leave_type_id': 3, 'name': 'Earned Leave', 'code': 'EL', 'available': 18, 'allocated': 18, 'used': 0, 'pending': 0, 'deducts_balance': true, 'credit_mode': 'el_accrual', 'is_paid': true},
      {'leave_type_id': 4, 'name': 'Compensatory Off', 'code': 'CO', 'available': 1, 'allocated': 1, 'used': 0, 'pending': 0, 'deducts_balance': true, 'credit_mode': 'comp_off', 'next_expiry': '2027-02-27', 'is_paid': true}]},
    '/me/leave/updates': {'leave': [], 'comp_off': []},
    '/me/comp-off': [{'id': 1, 'work_date': '2026-11-29', 'day_kind': 'weekly_off', 'days': 1, 'status': 'approved', 'remaining': 1, 'expires_on': '2027-02-27', 'reason': 'Slab casting on Sunday'}],
    '/me/expenses/summary': {'submitted': 2510, 'approved': 1660, 'paid': 6320, 'payable': 850},
    '/me/expenses': [{'id': 1, 'purpose': 'Fuel – site visit', 'claim_no': 'EXP-0012', 'expense_date': '2026-11-28', 'attachments': 1, 'submitted_amount': 850, 'status': 'submitted'}, {'id': 2, 'purpose': 'Cement samples', 'claim_no': 'EXP-0009', 'expense_date': '2026-11-22', 'attachments': 2, 'submitted_amount': 1240, 'status': 'approved'}, {'id': 3, 'purpose': 'Travel – Surat', 'claim_no': 'EXP-0004', 'expense_date': '2026-11-15', 'attachments': 1, 'submitted_amount': 420, 'status': 'paid'}],
    '/me/payslips': [{'id': 9, 'period': '2026-10', 'gross': 33000, 'net': 28450}],
    '/public/branding': {'company_name': 'Shree Deshik Infra', 'tagline': 'YOUR FUTURE, OUR FOUNDATION'},
  };
  final daily = [for (final (i, n) in [('Vansh Patel', 'Supervisor'), ('Krishna', 'Supervisor'), ('Ajay Moriya', 'Accountant'), ('Ramesh Bhai', 'Office Peon'), ('Bhavin Bhandari', 'Driver')].indexed)
    {'id': i + 1, 'name': n.$1, 'employee_code': 'SDI-000${i + 4}', 'designation': n.$2, 'site': i < 2 ? (i == 0 ? 'Ayodhya Villa' : 'Divine Enclave') : 'Head Office', 'phone': '98000000${i}0', 'status': i == 4 ? 'absent' : 'present',
     'punch_in_at': i == 4 ? null : iso(today.add(Duration(hours: 9, minutes: 10 + i * 7))), 'currently_working': i != 4, 'late_minutes': i == 3 ? 12 : 0, 'in_within_geofence': i != 1, 'in_distance_m': i == 1 ? 640 : 5, 'session_count': i == 0 ? 2 : 1}];
  routes['/dashboard'] = {'total_employees': 9, 'present': 4, 'absent': 1, 'on_leave': 1, 'late': 1, 'currently_working': 4};
  routes['/attendance/daily'] = daily;
  routes['/approvals/inbox'] = [{'id': 1, 'request_type': 'leave', 'title': 'Leave 4–5 Dec – Vansh Patel (SDI-0008)', 'summary': {'kind': 'full day', 'days': 2, 'reason': 'Family function'}}, {'id': 2, 'request_type': 'expense', 'title': 'Expense ₹ 850 – Krishna (SDI-0009)', 'summary': {'purpose': 'Fuel – site visit', 'bills': 1}}];
  routes['/materials/stock'] = [{'id': 1, 'name': 'Ayodhya Villa', 'low_count': 0, 'incoming_transfers': 0, 'items': [{'material_id': 1, 'name': 'Cement (OPC 53)', 'unit': 'bag', 'qty': 300, 'low': false}, {'material_id': 3, 'name': 'TMT Steel 12 mm', 'unit': 'kg', 'qty': 1850, 'low': false}, {'material_id': 7, 'name': 'Red bricks', 'unit': 'nos', 'qty': 1200, 'low': true}]},
    {'id': 2, 'name': 'Divine Enclave', 'low_count': 0, 'incoming_transfers': 1, 'items': [{'material_id': 1, 'name': 'Cement (OPC 53)', 'unit': 'bag', 'qty': 120, 'low': false}]}, {'id': 3, 'name': 'Rukmani Heights', 'low_count': 0, 'incoming_transfers': 0, 'items': []}];
  routes['/materials/movements?status=in_transit'] = [{'id': 9, 'kind': 'transfer', 'material': 'Cement (OPC 53)', 'unit': 'bag', 'quantity': '200', 'from_site': 'Ayodhya Villa', 'to_site': 'Divine Enclave', 'vehicle_no': 'GJ15 AB 1234', 'status': 'in_transit', 'movement_date': '$period-${now.day.toString().padLeft(2, '0')}'}];
  routes['/materials/movements'] = [routes['/materials/movements?status=in_transit'][0], {'id': 8, 'kind': 'in', 'material': 'Cement (OPC 53)', 'unit': 'bag', 'quantity': '500', 'site': 'Ayodhya Villa', 'status': 'done', 'movement_date': '$period-01', 'created_by_name': 'Ajay Moriya'}];
  routes['/vastu/access'] = [for (final (i, n) in [('Anjanilal Tiwari', 'Super Admin'), ('Ajay Moriya', 'Accountant'), ('Krishna', 'Site Manager'), ('Vansh Patel', 'Site Manager')].indexed) {'user_id': i + 1, 'name': n.$1, 'employee_code': 'SDI-000${i + 1}', 'role': n.$2, 'allowed': i.isEven, 'locked': i == 0}];
  routes['/crm/dashboard'] = {'funnel': [{'status': 'new', 'n': 40}, {'status': 'warm', 'n': 30}, {'status': 'ready_to_visit', 'n': 20}, {'status': 'visit_done', 'n': 16}, {'status': 'negotiation', 'n': 9}, {'status': 'booked', 'n': 6}],
    'visits': {'today': 6}, 'leads': {'followups_pending': 18}, 'team': [{'name': 'Ravi Shah', 'open': 24, 'calls': 61, 'visits': 9, 'bookings': 3}], 'sources': [{'source': 'Facebook', 'n': 52, 'booked': 3}],
    'units': [{'id': 1, 'name': 'Ayodhya Villa', 'location': 'Namdha, Vapi', 'crm_type': 'row_house', 'total': 51, 'booked': 38, 'sold': 0, 'available': 13}, {'id': 2, 'name': 'Divine Enclave', 'location': 'Sanjan', 'crm_type': 'mixed', 'total': 120, 'booked': 88, 'sold': 0, 'available': 32}]};
  routes['/crm/insights'] = {'month': {'leads': 245, 'calls': 312, 'visits': 48, 'bookings': 12, 'value': 41500000}, 'trend': {'leads': 18, 'calls': 12, 'visits': 15, 'bookings': -8},
    'tasks': {'followups': 12, 'overdue': 3, 'callbacks': 5, 'visits': 4, 'total': 24}, 'overview': {'total': 1248, 'booked': 74, 'mine': 120},
    'weekly': [for (var w = 0; w < 5; w++) {'label': 'W${w + 1}', 'leads': 30 + w * 9, 'visits': 6 + w, 'bookings': 1 + w % 3}], 'conversion_pct': 6.2, 'avg_closing_days': 21};
  routes['/crm/leads'] = [for (final (i, n) in [('Rahul Sharma', 'very_interested'), ('Priya Patel', 'warm'), ('Amit Desai', 'new'), ('Neha Joshi', 'cold')].indexed) {'id': i + 1, 'name': n.$1, 'phone': '98250${i}1234', 'project': i.isEven ? 'Ayodhya Villa' : 'Divine Enclave', 'status': n.$2, 'created_at': iso(today)}];
  // inventory of a tower (block A, floors G–4) for the Units / floor-wise screenshots
  routes['/crm/projects/2/units'] = [for (var f = 0; f <= 4; f++) for (var u = 1; u <= 4; u++) {'id': f * 10 + u, 'project_id': 2, 'label': f == 0 ? 'S-$u' : 'A-$f${'0$u'}', 'block': 'A', 'floor': f,
    'category': f == 0 ? 'Shop' : 'Flat', 'config': f == 0 ? 'Shop' : (u.isEven ? '3 BHK' : '2 BHK'), 'area_sqft': f == 0 ? 240 : (u.isEven ? 1170 : 650), 'rate': f == 0 ? 2400000 : (u.isEven ? 3600000 : 2200000), 'facing': u <= 2 ? 'East' : 'West',
    'status': const ['available', 'booked', 'hold', 'available', 'sold'][(f + u) % 5]}];
  routes['/crm/projects/2/charges/preview'] = {'total': 3912000, 'charges': [{'name': 'GST', 'amount': 180000}, {'name': 'Stamp duty', 'amount': 132000}]};
  return MockClient((req) async {
    if (req.url.path.endsWith('/auth/me')) { final m = Map<String, dynamic>.from(routes['/auth/me']); m['permissions'] = mePerms; m['role'] = meRole; return http.Response(jsonEncode(m), 200, headers: {'content-type': 'application/json; charset=utf-8'}); }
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
          await shot(t, const Shell(), n, then: () async { await t.tap(find.byKey(ValueKey('nav_$i'))); await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); });
        }
      }
    });
  }
  testWidgets('admin section', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    mePerms = ['*'];
    for (final (i, n) in [(5, '11_admin')]) { await shot(t, const Shell(), n, then: () async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); await t.pump(); await t.drag(find.byKey(const ValueKey('nav_0')), const Offset(-600, 0)); await t.pump(const Duration(milliseconds: 400)); await t.tap(find.byKey(ValueKey('nav_$i'))); await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); }); }
    await shot(t, Builder(builder: (_) => const MaterialsPageHost()), '12_material_stock');
    await shot(t, Builder(builder: (_) => const ApprovalsPage()), '13_approvals');
    await shot(t, Builder(builder: (_) => PeopleListHost()), '14_present_list');
    mePerms = [];
  });
  testWidgets('vastu compass', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    await t.runAsync(VastuRules.load);
    // the phone's sensor: top of the phone turned to 135 degrees (south-east), lying flat
    t.binding.defaultBinaryMessenger.setMockStreamHandler(const EventChannel('sdi/compass'), MockStreamHandler.inline(onListen: (_, s) => s.success({'h': 135.0, 'x': 0.0, 'y': 0.0, 'z': 1.0, 'a': 3.0, 's': 3, 'f': 42.0})));
    Future<void> wait() async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 400)); }); await t.pump(); await t.pump(const Duration(milliseconds: 300)); }
    await shot(t, const VastuPage(canGrant: true), '23_vastu_live', then: () async { await wait(); expect(find.textContaining('135°'), findsWidgets); expect(find.text('यहीं रोकें'), findsOneWidget); await t.tap(find.text('किचन')); await t.pump(); expect(find.text('किचन: सही दिशा'), findsOneWidget); await t.pump(const Duration(milliseconds: 400)); expect(t.getTopLeft(find.byKey(const ValueKey('vastu_live'))).dy, greaterThan(300), reason: 'choosing a room must not scroll the page'); });
    await shot(t, const VastuPage(canGrant: true), '24_vastu_rooms', br: Brightness.dark, then: () async { await wait(); await t.tap(find.text('कमरे')); await t.pump(); });
    await shot(t, const VastuPage(canGrant: true), '25_vastu_access', then: () async { await wait(); await t.tap(find.text('किसको दें')); await wait(); });
    // no sensor in the phone -> clear message, the finger still turns the chakra
    t.binding.defaultBinaryMessenger.setMockStreamHandler(const EventChannel('sdi/compass'), MockStreamHandler.inline(onListen: (_, s) => s.error(code: 'NO_SENSOR')));
    await shot(t, const VastuPage(), '26_vastu_no_sensor', then: () async { await wait(); expect(find.textContaining('sensor नहीं मिला'), findsOneWidget); expect(find.text('किसको दें'), findsNothing); await t.timedDragFrom(const Offset(195, 130), const Offset(90, 60), const Duration(milliseconds: 300)); });
  });
  testWidgets('sales app', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    mePerms = ['*'];
    for (final (i, n) in [(-1, '15_sales_home'), (1, '16_sales_leads'), (3, '17_sales_projects'), (4, '18_sales_reports'), (5, '19_sales_more')]) {
      await shot(t, const Shell(), n, then: () async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); await t.pump(); await t.drag(find.byKey(const ValueKey('nav_0')), const Offset(-600, 0)); await t.pump(const Duration(milliseconds: 400)); await t.tap(find.byKey(const ValueKey('nav_6')));
        await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 400)); }); await t.pump();
        if (i >= 0) { await t.tap(find.byKey(ValueKey('sales_nav_$i'))); await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 400)); }); await t.pump(); } });
    }
    mePerms = [];
  });
  testWidgets('sales inventory', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    mePerms = ['*']; myPerms = ['*'];
    final ps = [{'id': 2, 'name': 'Divine Enclave', 'location': 'Sanjan', 'crm_type': 'mixed', 'total': 20, 'available': 8, 'booked': 4, 'sold': 4, 'hold': 4}];
    await shot(t, UnitsPage(type: 'mixed', projects: ps, start: 2), '20_sales_units');
    await shot(t, UnitsPage(type: 'mixed', projects: ps, start: 2), '21_sales_units_floors', then: () async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); await t.pump(); await t.tap(find.byTooltip('Floor-wise')); await t.pump(); });
    mePerms = []; myPerms = [];
  });
  testWidgets('sales app – sales executive', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    mePerms = ['crm.leads.own'];
    await shot(t, const Shell(), '22_sales_more_executive', then: () async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); await t.pump(); await t.drag(find.byKey(const ValueKey('nav_0')), const Offset(-600, 0)); await t.pump(const Duration(milliseconds: 400)); await t.tap(find.byKey(const ValueKey('nav_5')));
      await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 400)); }); await t.pump(); await t.tap(find.byKey(const ValueKey('sales_nav_5'))); await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 400)); }); await t.pump(); });
    mePerms = [];
  });
  testWidgets('full version for Admin: one bar with the website groups', (t) async {
    t.view.physicalSize = const Size(390, 844) * 3; t.view.devicePixelRatio = 3; addTearDown(t.view.reset);
    mePerms = ['*']; meRole = 'admin'; Office.supported = true; Office.testPage = const Center(child: Text('OFFICE PAGE'));
    void menu() { // the website reports this; it is cleared when the page closes
      Office.groups.value = ['Overview', 'Projects', 'Pre-sales', 'Sales', 'Post-sales', 'Construction', 'HR', 'Accounts', 'Administration']; Office.active.value = 'Sales'; Office.badge.value = 3; }
    menu();
    Future<void> wait() async { await t.runAsync(() async { await Future<void>.delayed(const Duration(milliseconds: 300)); }); await t.pump(); await t.pump(const Duration(milliseconds: 400)); }
    await shot(t, const Shell(), '27_admin_full', then: () async { await wait(); expect(find.text('OFFICE PAGE'), findsOneWidget); expect(find.text('Projects'), findsOneWidget); });
    menu();
    await shot(t, const Shell(), '28_admin_bar_end', then: () async { await wait(); await t.drag(find.byKey(const ValueKey('nav_3')), const Offset(-1200, 0)); await wait(); expect(find.text('Phone tools'), findsOneWidget); await t.tap(find.text('Phone tools')); await wait(); expect(find.text('Vastu Compass'), findsOneWidget); });
    Office.supported = false; Office.testPage = null; Office.groups.value = const []; mePerms = []; meRole = 'employee';
  });
  testWidgets('tablet', (t) async {
    t.view.physicalSize = const Size(800, 1280) * 2; t.view.devicePixelRatio = 2; addTearDown(t.view.reset);
    await shot(t, const Shell(), '10_home_tablet');
  });
}
