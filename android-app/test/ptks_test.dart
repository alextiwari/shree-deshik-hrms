import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sdi_employee/core/api.dart';
import 'package:sdi_employee/core/theme.dart';
import 'package:sdi_employee/screens/ptks.dart';
import 'package:sdi_employee/screens/common.dart';

final book = {'bill_photos': true, 'total_in': 500000, 'total_out': 617539, 'balance': -117539, 'names_in': ['Sample Buyer Unit 1', 'Sample Buyer Unit 2'], 'names_out': ['Sample Tanker', 'Labour', 'Sample Traders'], 'types': ['Bathroom', 'Labour', 'Water Tanker'], 'months': [{'month': '2026-12', 'opening': -268479, 'tin': 150000, 'tout': 9000, 'closing': -127479}, {'month': '2026-11', 'opening': 0, 'tin': 0, 'tout': 19690, 'closing': -19690}], 'rows': [
  {'tab': 'Dec 2026', 'line': 9, 'date': '2026-12-24', 'side': 'IN', 'name': 'Sample Buyer Unit 1', 'amount': 150000, 'type': '', 'remarks': ''},
  {'tab': 'Dec 2026', 'line': 9, 'date': '2026-12-08', 'side': 'OUT', 'name': 'Sample Cleaner', 'amount': 9000, 'type': 'Cleaning', 'remarks': 'Site cleaning'},
  {'tab': 'Dec 2026', 'line': 9, 'date': '2026-11-03', 'side': 'OUT', 'name': 'Sample Traders', 'amount': 19690, 'type': 'Bathroom', 'remarks': '6 WC, 15 jali', 'bills': ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']},
  {'tab': 'Dec 2026', 'line': 9, 'date': '2026-10-21', 'side': 'OUT', 'name': 'Sample Traders', 'amount': 60000, 'type': 'Bathroom', 'remarks': ''}]};
final sent = <Map>[]; final paths = <String>[];
Future<void> fonts() async {
  final dir = '${Platform.environment['FLUTTER_ROOT'] ?? ''}/bin/cache/artifacts/material_fonts';
  Future<void> fam(String n, List<String> fs) async { final l = FontLoader(n); for (final f in fs) { final x = File('$dir/$f'); if (x.existsSync()) l.addFont(Future.value(ByteData.view(x.readAsBytesSync().buffer))); } await l.load(); }
  await fam('Roboto', ['Roboto-Regular.ttf', 'Roboto-Medium.ttf', 'Roboto-Bold.ttf', 'Roboto-Black.ttf']); await fam('MaterialIcons', ['MaterialIcons-Regular.otf']);
}
Future<void> open(WidgetTester t) async {
  t.view.physicalSize = const Size(1080, 2340); t.view.devicePixelRatio = 2.75; addTearDown(t.view.reset); sent.clear(); paths.clear();
  await t.runAsync(fonts); Api.I.token = 'x';
  Api.I.client = MockClient((q) async { http.Response j(Object o, [int s = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), s);
    if (q.method == 'POST') { final b = jsonDecode(q.body) as Map; sent.add(b); paths.add(q.url.path); return b['amount'] == 777 && b['allow_duplicate'] != true ? j({'message': 'DUPLICATE: Dec 2026, line 18'}, 409) : j({'tab': 'Dec 2026', 'line': 19}); }
    return j(book); });
  await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: Brand.theme(Brightness.light), home: const PtksPage())); await t.pumpAndSettle();
}
Finder field(String l) => find.widgetWithText(TextField, l);
void main() {
  test('icon only for Admin and Super Admin, whatever rights others have', () {
    addTearDown(() { myRoles = []; myPerms = []; });
    for (final r in ['founder', 'director', 'hr_manager', 'accountant', 'site_manager', 'employee']) { myRoles = [r]; myPerms = ['*']; expect(isAdminRole, false, reason: r); }
    for (final r in ['admin', 'super_admin']) { myRoles = [r]; expect(isAdminRole, true); }
    myRoles = ['employee', 'admin']; expect(isAdminRole, true);
  });
  testWidgets('an expense: name picked, type fills itself, duplicate is asked, sent once per entry', (t) async {
    await open(t); expect(find.text('PENDING TO PAY'), findsOneWidget);
    await t.enterText(field('Paid to'), 'trader'); await t.pumpAndSettle(); await t.tap(find.widgetWithText(ListTile, 'Sample Traders')); await t.pumpAndSettle();
    expect(find.widgetWithText(TextField, 'Bathroom'), findsOneWidget);
    await t.enterText(field('Amount'), '777'); await t.pumpAndSettle();
    if (autoUpdateGoldenFiles) await expectLater(find.byType(PtksPage), matchesGoldenFile('goldens/ptks_entry.png'));
    await t.ensureVisible(find.text('DONE')); await t.pumpAndSettle(); await t.tap(find.text('DONE')); await t.pumpAndSettle();
    expect(find.text('Duplicate entry'), findsOneWidget); await t.tap(find.text('Yes, add')); await t.pumpAndSettle();
    expect(sent.length, 2); expect(sent[0]['id'], sent[1]['id']); expect(sent[1]['allow_duplicate'], true); expect(sent[1]['type'], 'Bathroom'); expect(find.text('Last added'), findsOneWidget);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
  });
  testWidgets('a payment in: a new name can be typed, no expense type; empty fields are not sent', (t) async {
    await open(t); await t.tap(find.text('PAYMENT IN').last); await t.pumpAndSettle(); expect(field('Expense type'), findsNothing);
    await t.ensureVisible(find.text('DONE')); await t.pumpAndSettle(); await t.tap(find.text('DONE')); await t.pumpAndSettle(); expect(sent, isEmpty);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
    await t.enterText(field('Received from'), 'New Person'); await t.enterText(field('Amount'), '1,50,000'); await t.pumpAndSettle();
    await t.ensureVisible(find.text('DONE')); await t.pumpAndSettle(); await t.tap(find.text('DONE')); await t.pumpAndSettle();
    expect(sent.single['side'], 'IN'); expect(sent.single['name'], 'New Person'); expect(sent.single['amount'], 150000); expect(sent.single.containsKey('type'), false);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
  });
  testWidgets('one tap on the date opens the calendar', (t) async { await open(t); await t.tap(find.byIcon(Icons.calendar_month).first); await t.pumpAndSettle(); expect(find.byType(DatePickerDialog), findsOneWidget); });
  testWidgets('view: search, totals of what is shown, name wise', (t) async {
    await open(t); await t.tap(find.text('VIEW')); await t.pumpAndSettle(); expect(find.text('4 entries'), findsOneWidget);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(PtksPage), matchesGoldenFile('goldens/ptks_view.png'));
    await t.enterText(find.byType(TextField).first, 'traders'); await t.pumpAndSettle(); expect(find.text('2 entries'), findsOneWidget); expect(find.textContaining('79,690'), findsWidgets);
    await t.tap(find.text('Name wise')); await t.pumpAndSettle(); expect(find.text('1 name'), findsOneWidget);
  });
  testWidgets('an entry can be changed and deleted; the shown line goes along as proof', (t) async {
    await open(t); await t.tap(find.text('VIEW')); await t.pumpAndSettle(); await t.tap(find.text('Sample Cleaner')); await t.pumpAndSettle(); await t.tap(find.text('Edit')); await t.pumpAndSettle();
    expect(find.widgetWithText(TextField, '9000'), findsOneWidget); await t.enterText(field('Amount'), '9500'); await t.pumpAndSettle(); await t.ensureVisible(find.text('SAVE')); await t.pumpAndSettle(); await t.tap(find.text('SAVE')); await t.pumpAndSettle();
    expect(paths.single, '/api/ptks/entry/edit'); expect(sent.single['amount'], 9500); expect(sent.single['old']['amount'], 9000); expect(sent.single['old']['line'], 9); expect(find.text('Edit entry'), findsNothing);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
    await t.tap(find.text('Sample Cleaner')); await t.pumpAndSettle(); await t.tap(find.text('Delete')); await t.pumpAndSettle(); expect(sent.length, 1, reason: 'asks first'); await t.tap(find.text('Yes, delete')); await t.pumpAndSettle();
    expect(paths.last, '/api/ptks/entry/delete'); expect(sent.last['old']['name'], 'Sample Cleaner'); await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
  });
  testWidgets('print: all, or the ticked months', (t) async {
    await open(t); await t.tap(find.text('PRINT')); await t.pumpAndSettle(); expect(find.text('PRINT ALL MONTHS'), findsOneWidget); expect(find.text('December 2026'), findsOneWidget);
    if (autoUpdateGoldenFiles) await expectLater(find.byType(PtksPage), matchesGoldenFile('goldens/ptks_print.png'));
    await t.tap(find.byType(Checkbox).first); await t.pumpAndSettle(); expect(find.text('PRINT 1 SELECTED'), findsOneWidget);
  });
  testWidgets('bills: shown on the entry; edit keeps them, taking one off sends an empty list; none for a payment in', (t) async {
    await open(t); expect(find.text('Bill photo'), findsOneWidget); await t.tap(find.text('PAYMENT IN').last); await t.pumpAndSettle(); expect(find.text('Bill photo'), findsNothing);
    await t.tap(find.text('VIEW')); await t.pumpAndSettle(); expect(find.textContaining('📎 Bill'), findsOneWidget);
    await t.tap(find.textContaining('6 WC')); await t.pumpAndSettle(); expect(find.text('View bill'), findsOneWidget); await t.tap(find.text('Edit')); await t.pumpAndSettle();
    await t.ensureVisible(find.text('SAVE')); await t.pumpAndSettle(); await t.tap(find.text('SAVE')); await t.pumpAndSettle(); expect(sent.last['bills'], ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
    await t.tap(find.textContaining('6 WC')); await t.pumpAndSettle(); await t.tap(find.text('Edit')); await t.pumpAndSettle(); await t.ensureVisible(find.byIcon(Icons.close)); await t.pumpAndSettle(); await t.tap(find.byIcon(Icons.close)); await t.pumpAndSettle();
    await t.ensureVisible(find.text('SAVE')); await t.pumpAndSettle(); await t.tap(find.text('SAVE')); await t.pumpAndSettle(); expect(sent.last['bills'], []);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
    await t.tap(find.text('Sample Cleaner')); await t.pumpAndSettle(); expect(find.text('Add bill photo'), findsOneWidget); await t.tap(find.text('Edit')); await t.pumpAndSettle(); await t.ensureVisible(find.text('SAVE')); await t.pumpAndSettle(); await t.tap(find.text('SAVE')); await t.pumpAndSettle();
    expect(sent.last.containsKey('bills'), false, reason: 'no bill before, none now'); await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
  });
  test('typed dates: digits alone, with / or -, and wrong ones', () {
    String type(String s) { var v = TextEditingValue.empty; for (final ch in s.split('')) { v = PtksDateFormatter().formatEditUpdate(v, TextEditingValue(text: v.text + ch)); } return v.text; }
    for (final x in ['09062026', '9/6/2026', '9-6-2026', '09/06/2026', '9.6.2026', '09-06-2026999']) { expect(type(x), '09-06-2026', reason: x); }
    expect(type('31122026'), '31-12-2026'); expect(PtksDateFormatter.parse('09-06-2026'), DateTime(2026, 6, 9)); expect(PtksDateFormatter.parse('31-02-2026'), isNull); expect(PtksDateFormatter.parse('09-06-20'), isNull);
    expect(PtksDateFormatter.format('09-'), '09', reason: 'backspace works');
  });
  testWidgets('entry with a typed back date; a wrong date is not sent', (t) async {
    await open(t); final f = find.descendant(of: find.byKey(const ValueKey('ptks_date')), matching: find.byType(TextField));
    await t.enterText(field('Paid to'), 'Sample Tanker'); await t.enterText(field('Expense type'), 'Water Tanker'); await t.enterText(field('Amount'), '700');
    await t.enterText(f, '31022026'); await t.pumpAndSettle(); expect(find.text('There is no such date'), findsOneWidget); await t.ensureVisible(find.text('DONE')); await t.pumpAndSettle(); await t.tap(find.text('DONE')); await t.pumpAndSettle(); expect(sent, isEmpty);
    await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
    await t.enterText(f, '09062026'); await t.pumpAndSettle(); expect(t.widget<TextField>(f).controller!.text, '09-06-2026'); expect(find.text('Tuesday'), findsOneWidget);
    await t.ensureVisible(find.text('DONE')); await t.pumpAndSettle(); await t.tap(find.text('DONE')); await t.pumpAndSettle(); expect(sent.single['date'], '2026-06-09'); await t.pump(const Duration(seconds: 5)); await t.pumpAndSettle();
  });
  testWidgets('view: find by date, typed in the date box or in the search', (t) async {
    await open(t); await t.tap(find.text('VIEW')); await t.pumpAndSettle(); final f = find.descendant(of: find.byKey(const ValueKey('ptks_day')), matching: find.byType(TextField));
    await t.enterText(f, '03112026'); await t.pumpAndSettle(); expect(find.text('1 entries'), findsOneWidget); await t.tap(find.byTooltip('Clear date')); await t.pumpAndSettle(); expect(find.text('4 entries'), findsOneWidget);
    for (final x in ['3/11/2026', '03-11-2026']) { await t.enterText(find.byType(TextField).first, x); await t.pumpAndSettle(); expect(find.text('1 entries'), findsOneWidget, reason: x); }
  });
}
