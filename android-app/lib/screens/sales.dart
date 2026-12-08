import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart' show DateFormat;
import '../core/api.dart';
import '../core/lang.dart';
import '../core/location.dart';
import '../core/session.dart';
import 'common.dart';
import 'crm.dart';

/// Sales CRM – premium dark navy + gold app (own bottom menu: Home · Leads · Tasks · Projects · Reports · More).
const kGold = Color(0xFFF5B301), kGold2 = Color(0xFFC98A06), kNavy = Color(0xFF070E1C), kCard = Color(0xFF101A2E), kCard2 = Color(0xFF15223B), kLine = Color(0x2EFFFFFF), kMuted = Color(0xFF9AA6BD);
const kGreen = Color(0xFF22B573), kBlue = Color(0xFF2F80ED), kPurple = Color(0xFF8E5CF7), kRed = Color(0xFFE5484D), kOrange = Color(0xFFF08A24);

ThemeData salesTheme(BuildContext c) {
  final base = ThemeData(brightness: Brightness.dark, useMaterial3: true, colorScheme: ColorScheme.fromSeed(seedColor: kGold, brightness: Brightness.dark, surface: kCard, primary: kGold));
  return base.copyWith(scaffoldBackgroundColor: kNavy, cardColor: kCard, canvasColor: kCard,
    appBarTheme: const AppBarTheme(backgroundColor: kNavy, foregroundColor: Colors.white, elevation: 0, centerTitle: true),
    chipTheme: base.chipTheme.copyWith(backgroundColor: kCard, selectedColor: kGold, labelStyle: const TextStyle(color: Colors.white), secondaryLabelStyle: const TextStyle(color: Colors.black), side: const BorderSide(color: kLine), shape: const StadiumBorder()),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: kCard, border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: kLine)), enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: kLine))),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(backgroundColor: kGold, foregroundColor: Colors.black),
    textTheme: base.textTheme.apply(bodyColor: Colors.white, displayColor: Colors.white));
}

Widget goldText(String t, {double size = 18}) => Text(t, style: TextStyle(fontSize: size, fontWeight: FontWeight.w900, color: kGold));
/// Company logo (assets/logo.png = Shree Deshik Infra mark) + name.
Widget logoMark({double size = 1}) => Row(mainAxisSize: MainAxisSize.min, children: [
  Container(width: 42 * size, height: 42 * size, padding: EdgeInsets.all(4 * size), decoration: BoxDecoration(color: kNavy, borderRadius: BorderRadius.circular(11 * size), border: Border.all(color: kGold.withValues(alpha: .55))),
    child: Image.asset('assets/logo.png', fit: BoxFit.contain, errorBuilder: (_, __, ___) => Icon(Icons.roofing, color: kGold, size: 24 * size))),
  SizedBox(width: 8 * size),
  Flexible(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
    Text('SHREE DESHIK', maxLines: 1, overflow: TextOverflow.fade, softWrap: false, style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 15 * size, letterSpacing: .8, height: 1.1)),
    Text('INFRA  ·  SDI HRMS', maxLines: 1, overflow: TextOverflow.fade, softWrap: false, style: TextStyle(color: kGold, fontWeight: FontWeight.w800, fontSize: 10.5 * size, letterSpacing: 1.2, height: 1.2))]))]);
BoxDecoration glow(Color c, {double r = 18}) => BoxDecoration(borderRadius: BorderRadius.circular(r), gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [c.withValues(alpha: .32), c.withValues(alpha: .08)]), border: Border.all(color: c.withValues(alpha: .7), width: 1.2));
Widget sectionHead(IconData ic, String t, {String? action, VoidCallback? onAction, String? sub}) => Padding(padding: const EdgeInsets.fromLTRB(2, 18, 2, 10), child: Row(children: [Icon(ic, color: kGold, size: 22), const SizedBox(width: 8),
  Flexible(child: Text(L.t(t), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800))), if (sub != null) Text('  ${L.t(sub)}', style: const TextStyle(color: kMuted, fontSize: 12.5)), const Spacer(),
  if (action != null) InkWell(onTap: onAction, child: Row(children: [Text(L.t(action), style: const TextStyle(color: kGold, fontWeight: FontWeight.w700, fontSize: 13)), const Icon(Icons.arrow_forward, color: kGold, size: 16)]))]));
String ago(dynamic d) { final t = DateTime.tryParse('${d ?? ''}')?.toLocal(); if (t == null) return ''; final n = DateTime.now(); final days = DateTime(n.year, n.month, n.day).difference(DateTime(t.year, t.month, t.day)).inDays; return days == 0 ? L.t('Today') : days == 1 ? L.t('Yesterday') : DateFormat('d MMM').format(t); }
Widget countPill(dynamic n, Color c) => Container(constraints: const BoxConstraints(minWidth: 34), padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(20)), child: Text('$n'.padLeft(2, '0'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)));

/* ======================================================================== shell with its own bottom menu */
class SalesApp extends StatefulWidget { final List perms; final VoidCallback onExit; final void Function(int tab)? onHrmsTab;
  const SalesApp({super.key, required this.perms, required this.onExit, this.onHrmsTab}); @override State<SalesApp> createState() => SalesAppState(); }
class SalesAppState extends State<SalesApp> {
  int i = 0; final seen = <int>{0}; int k = 0; int tasks = 0;
  bool has(String p) => widget.perms.contains('*') || widget.perms.contains(p);
  void go(int n) => setState(() { i = n; seen.add(n); });
  void refresh() => setState(() => k++);
  void setTasks(int t) { if (mounted && tasks != t) setState(() => tasks = t); }
  /// Leave Sales and open an HRMS tab: 0 = Home (Punch In / Out), 1 = Attendance, 2 = Leave, 3 = Money, 4 = Me.
  void hrms(int tab) { final f = widget.onHrmsTab; if (f != null) { f(tab); } else { widget.onExit(); } }
  @override Widget build(BuildContext c) {
    final pages = <Widget>[SalesHome(key: ValueKey('h$k'), app: this), SalesLeads(key: ValueKey('l$k')), SalesTasks(key: ValueKey('t$k'), app: this), SalesProjects(key: ValueKey('p$k'), app: this), SalesReports(key: ValueKey('r$k')), SalesMore(app: this)];
    final items = [(Icons.home_outlined, Icons.home_rounded, 'Home'), (Icons.people_alt_outlined, Icons.people_alt, 'Leads'), (Icons.assignment_turned_in_outlined, Icons.assignment_turned_in, 'Tasks'), (Icons.apartment_outlined, Icons.apartment, 'Projects'), (Icons.bar_chart_outlined, Icons.bar_chart, 'Reports'), (Icons.grid_view_outlined, Icons.grid_view_rounded, 'More')];
    return Theme(data: salesTheme(c), child: Scaffold(
      drawer: Drawer(backgroundColor: kCard, child: SafeArea(child: ListView(children: [Padding(padding: const EdgeInsets.all(18), child: logoMark()),
        for (final (n, it) in items.indexed) ListTile(leading: Icon(it.$2, color: i == n ? kGold : Colors.white70), title: Text(L.t(it.$3)), selected: i == n, onTap: () { Navigator.pop(c); go(n); }),
        const Divider(color: kLine),
        Padding(padding: const EdgeInsets.fromLTRB(16, 4, 16, 4), child: Text(L.t('Attendance & HR'), style: const TextStyle(color: kMuted, fontSize: 12, fontWeight: FontWeight.w700))),
        ListTile(leading: const Icon(Icons.fingerprint, color: kGreen), title: Text(L.t('Punch In / Out')), onTap: () { Navigator.pop(c); hrms(0); }),
        ListTile(leading: const Icon(Icons.calendar_month, color: kBlue), title: Text(L.t('My Attendance')), onTap: () { Navigator.pop(c); hrms(1); }),
        ListTile(leading: const Icon(Icons.flight_takeoff, color: kOrange), title: Text(L.t('Leave')), onTap: () { Navigator.pop(c); hrms(2); }),
        ListTile(leading: const Icon(Icons.exit_to_app, color: kGold), title: Text(L.t('Back to HRMS (attendance, leave …)')), onTap: () { Navigator.pop(c); widget.onExit(); })]))),
      body: IndexedStack(index: i, children: [for (var n = 0; n < pages.length; n++) seen.contains(n) ? pages[n] : const SizedBox.shrink()]),
      bottomNavigationBar: Container(decoration: const BoxDecoration(color: Color(0xFF0B1426), border: Border(top: BorderSide(color: kLine))), child: SafeArea(top: false, child: SizedBox(height: 68, child: Row(children: [
        for (final (n, it) in items.indexed) Expanded(child: InkWell(key: ValueKey('sales_nav_$n'), onTap: () => go(n), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 6), child: AnimatedContainer(duration: const Duration(milliseconds: 220),
          decoration: n == i ? BoxDecoration(borderRadius: BorderRadius.circular(16), gradient: const LinearGradient(colors: [Color(0xFFF7C948), kGold2]), boxShadow: [BoxShadow(color: kGold.withValues(alpha: .35), blurRadius: 12)]) : null,
          child: Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(n == i ? it.$2 : it.$1, color: n == i ? Colors.black : Colors.white70, size: 23), const SizedBox(height: 2),
            FittedBox(fit: BoxFit.scaleDown, child: Text(L.t(it.$3), maxLines: 1, style: TextStyle(fontSize: 11.5, fontWeight: n == i ? FontWeight.w900 : FontWeight.w600, color: n == i ? Colors.black : Colors.white70)))]),
            if (n == 2 && tasks > 0) Positioned(top: 0, right: 8, child: Container(padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1), decoration: BoxDecoration(color: kRed, borderRadius: BorderRadius.circular(10)), child: Text('$tasks', style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800))))])))))]))))));
  }
}

/* ======================================================================== home */
class SalesHome extends StatefulWidget { final SalesAppState app; const SalesHome({super.key, required this.app}); @override State<SalesHome> createState() => _SalesHomeS(); }
class _SalesHomeS extends State<SalesHome> {
  int k = 0;
  void refresh() => setState(() => k++);
  @override Widget build(BuildContext c) => Loader<List>(key: ValueKey(k), load: () async => [await Api.I.get('/crm/dashboard'), await Api.I.get('/crm/insights')], builder: (c, d, _) {
    final dash = Map.from(d[0]), ins = Map.from(d[1]); final mo = Map.from(ins['month'] ?? {}), tr = Map.from(ins['trend'] ?? {}), tk = Map.from(ins['tasks'] ?? {}), ov = Map.from(ins['overview'] ?? {});
    WidgetsBinding.instance.addPostFrameCallback((_) { final t = (tk['total'] as num?)?.toInt() ?? 0; if (mounted) widget.app.setTasks(t); });
    final wide = MediaQuery.of(c).size.width >= 560;
    return ListView(padding: EdgeInsets.zero, children: [
      _hero(c),
      Padding(padding: const EdgeInsets.fromLTRB(14, 6, 14, 24), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _greeting(c),
        const SizedBox(height: 12),
        _attendance(c),
        const SizedBox(height: 12),
        Row(children: [
          _kpi(Icons.groups_rounded, kGold, mo['leads'], 'Total Leads', tr['leads'], () => widget.app.go(1)), _kpi(Icons.call, kGreen, mo['calls'], 'Calls Done', tr['calls'], () => open(c, const TelecallPage())),
          _kpi(Icons.location_on, kBlue, mo['visits'], 'Site Visits', tr['visits'], () => open(c, const SalesVisits())), _kpi(Icons.handshake, kPurple, mo['bookings'], 'Bookings', tr['bookings'], () => open(c, const BookingsPage()))]),
        sectionHead(Icons.bolt, 'Quick Actions'),
        _quick(c),
        const SizedBox(height: 14),
        if (wide) IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Expanded(child: pipelineCard(c, dash)), const SizedBox(width: 10), Expanded(child: _tasks(c, tk))]))
        else ...[pipelineCard(c, dash), const SizedBox(height: 10), _tasks(c, tk)],
        sectionHead(Icons.apartment, 'Projects & Inventory', action: 'View All', onAction: () => widget.app.go(3)),
        SizedBox(height: 178, child: ListView(scrollDirection: Axis.horizontal, children: [for (final p in (dash['units'] as List? ?? [])) projectMini(c, Map.from(p), () => widget.app.go(3))])),
        sectionHead(Icons.insert_chart_outlined, 'Sales Performance', sub: '(This Month)', action: 'View Reports', onAction: () => widget.app.go(4)),
        GridView.count(crossAxisCount: wide ? 4 : 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 2.5, children: [
          _perf(Icons.groups, kPurple, '${ov['total'] ?? 0}', 'Total Leads', () async => widget.app.go(1)), _perf(Icons.track_changes, kGreen, '${mo['visits'] ?? 0}', 'Site Visits', () => open(c, const SalesVisits())),
          _perf(Icons.handshake, kOrange, '${mo['bookings'] ?? 0}', 'Bookings', () => open(c, const BookingsPage())), _perf(Icons.account_balance_wallet, kBlue, crs(mo['value']), 'Booking Value', () => open(c, const BookingsPage()))]),
      ])),
    ]);
  });

  Widget _hero(BuildContext c) => Container(height: 238 + MediaQuery.of(c).padding.top, decoration: const BoxDecoration(image: DecorationImage(image: AssetImage('assets/projects/ayodhya_row.jpg'), fit: BoxFit.cover, alignment: Alignment(.3, 0))),
    child: Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: [Color(0xF2070E1C), Color(0x99070E1C), Color(0x22070E1C)])),
      child: Container(decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.transparent, Colors.transparent, kNavy], stops: [0, .62, 1])),
        padding: EdgeInsets.fromLTRB(8, MediaQuery.of(c).padding.top + 6, 14, 0), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Builder(builder: (b) => IconButton(icon: const Icon(Icons.menu, color: Colors.white, size: 28), onPressed: () => Scaffold.of(b).openDrawer())),
            Expanded(child: Align(alignment: Alignment.centerLeft, child: InkWell(onTap: () => widget.app.go(0), child: logoMark()))),
            IconButton(tooltip: L.t("Today's Tasks"), icon: const Icon(Icons.notifications_none, color: Colors.white, size: 27), onPressed: () { SalesTasks.startTab = 0; widget.app.go(2); }),
            InkWell(customBorder: const CircleBorder(), onTap: () => _meSheet(c), child: Container(width: 42, height: 42, alignment: Alignment.center, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: kGold, width: 2), color: kNavy), child: Text(initials(Session.I.name ?? 'AT'), style: const TextStyle(color: kGold, fontWeight: FontWeight.w900))))]),
          const SizedBox(height: 14),
          Padding(padding: const EdgeInsets.only(left: 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Sales CRM', style: TextStyle(fontSize: 34, fontWeight: FontWeight.w900, color: Colors.white, height: 1.1)),
            const SizedBox(height: 4), _heroLinks(c),
            const SizedBox(height: 8), Container(width: 54, height: 3, decoration: BoxDecoration(color: kGold, borderRadius: BorderRadius.circular(3)))]))]))));
  /// "Leads · Site Visits · Follow-ups · Bookings" – every word opens its page.
  Widget _heroLinks(BuildContext c) { final a = widget.app;
    final links = <(String, Future<void> Function())>[('Leads', () async => a.go(1)), ('Site Visits', () => open(c, const SalesVisits())), ('Follow-ups', () async { SalesTasks.startTab = 0; a.go(2); }), ('Bookings', () => open(c, const BookingsPage()))];
    return Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [for (final (n, l) in links.indexed) ...[
      if (n > 0) const Text(' · ', style: TextStyle(color: Colors.white54, fontSize: 14)),
      InkWell(onTap: () async { await l.$2(); refresh(); }, child: Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Text(L.t(l.$1), style: const TextStyle(color: Colors.white, fontSize: 14, decoration: TextDecoration.underline, decorationColor: Colors.white38))))]]);
  }
  /// Tap on the round name badge (top right): attendance, leave, back to HRMS.
  void _meSheet(BuildContext c) { final a = widget.app;
    showModalBottomSheet(context: c, backgroundColor: kCard, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
      ListTile(leading: CircleAvatar(backgroundColor: kGold, child: Text(initials(Session.I.name ?? 'AT'), style: const TextStyle(color: Colors.black, fontWeight: FontWeight.w900))), title: Text(Session.I.name ?? '', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(L.t('Shree Deshik Infra'))),
      const Divider(color: kLine, height: 1),
      ListTile(leading: const Icon(Icons.fingerprint, color: kGreen), title: Text(L.t('Punch In / Out')), onTap: () { Navigator.pop(s); a.hrms(0); }),
      ListTile(leading: const Icon(Icons.calendar_month, color: kBlue), title: Text(L.t('My Attendance')), onTap: () { Navigator.pop(s); a.hrms(1); }),
      ListTile(leading: const Icon(Icons.flight_takeoff, color: kOrange), title: Text(L.t('Leave')), onTap: () { Navigator.pop(s); a.hrms(2); }),
      ListTile(leading: const Icon(Icons.person, color: kGold), title: Text(L.t('My details')), onTap: () { Navigator.pop(s); a.hrms(4); }),
      ListTile(leading: const Icon(Icons.exit_to_app, color: Colors.white70), title: Text(L.t('Back to HRMS (attendance, leave …)')), onTap: () { Navigator.pop(s); a.widget.onExit(); })])));
  }
  /// Big, always-visible way to attendance from Sales.
  Widget _attendance(BuildContext c) { final a = widget.app;
    return InkWell(key: const ValueKey('sales_attendance'), borderRadius: BorderRadius.circular(16), onTap: () => a.hrms(0), child: Container(padding: const EdgeInsets.fromLTRB(12, 10, 8, 10), decoration: glow(kGreen, r: 16), child: Row(children: [
      Container(width: 40, height: 40, decoration: const BoxDecoration(color: kGreen, shape: BoxShape.circle), child: const Icon(Icons.fingerprint, color: Colors.white, size: 26)), const SizedBox(width: 10),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t('Attendance'), style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)), Text(L.t('Punch In / Out · My attendance · Leave'), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, color: kMuted))])),
      FilledButton(style: FilledButton.styleFrom(backgroundColor: kGreen, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(horizontal: 12), minimumSize: const Size(0, 36)), onPressed: () => a.hrms(0), child: Text(L.t('Punch'), style: const TextStyle(fontWeight: FontWeight.w800))),
      const SizedBox(width: 6),
      SizedBox(width: 40, child: IconButton(tooltip: L.t('My Attendance'), onPressed: () => a.hrms(1), icon: const Icon(Icons.calendar_month, color: Colors.white)))])));
  }
  Widget _greeting(BuildContext c) { final h = DateTime.now().hour; final n = (Session.I.name ?? '').split(' ').first;
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: InkWell(onTap: () { SalesTasks.startTab = 0; widget.app.go(2); }, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('${L.t(h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening')}${n.isEmpty ? '' : ', $n'} 👋', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
      Text(L.t("Here's your sales performance today."), style: const TextStyle(color: kMuted, fontSize: 13))]))),
      InkWell(borderRadius: BorderRadius.circular(12), onTap: () { SalesTasks.startTab = 0; widget.app.go(2); },
        child: Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7), decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: kLine)), child: Row(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.calendar_month, size: 16, color: Colors.white70), const SizedBox(width: 5), Text(DateFormat('dd MMM, EEE').format(DateTime.now()), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700))])))]); }
  Widget _kpi(IconData ic, Color col, dynamic v, String l, dynamic t, VoidCallback on) { final up = ((t as num?) ?? 0) >= 0;
    return Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(borderRadius: BorderRadius.circular(18), onTap: on, child: Container(padding: const EdgeInsets.fromLTRB(9, 10, 6, 10), decoration: glow(col), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(width: 30, height: 30, decoration: BoxDecoration(color: col, shape: BoxShape.circle), child: Icon(ic, color: Colors.white, size: 17)), const SizedBox(height: 6),
      FittedBox(fit: BoxFit.scaleDown, child: Text('${v ?? 0}'.padLeft(2, '0'), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900, height: 1))),
      Text(L.t(l), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600)),
      FittedBox(fit: BoxFit.scaleDown, child: Text('${up ? '↑' : '↓'} ${up ? '+' : ''}${t ?? 0}%', style: TextStyle(color: up ? kGreen : kRed, fontWeight: FontWeight.w800, fontSize: 12)))]))))); }
  Widget _quick(BuildContext c) { final a = widget.app;
    Widget ic(IconData i) => Icon(i, color: kGold, size: 28);
    final acts = <(Widget, String, Future<void> Function())>[(ic(Icons.person_add_alt_1), 'Add Lead', () => open(c, const NewLeadPage())), (ic(Icons.call), 'Call Leads', () => open(c, a.has('crm.telecall') ? const TelecallPage() : const LeadsPage(tab: 'today'))),
      (waLogo(size: 30), 'WhatsApp Call', () => pickLead(c, 'WhatsApp Call', (l) => waCall(c, l))),
      (ic(Icons.location_on), 'Site Visit', () => open(c, const SalesVisits())), (ic(Icons.event_available), 'Follow-up', () async { SalesTasks.startTab = 0; a.go(2); }), (const Icon(Icons.fingerprint, color: kGreen, size: 30), 'Attendance', () async => a.hrms(0)),
      (ic(Icons.apartment), 'Add Booking', () => open(c, const InventoryPage())), (ic(Icons.bar_chart), 'Reports', () async => a.go(4))];
    return SizedBox(height: 86, child: ListView(scrollDirection: Axis.horizontal, children: [for (final q in acts) Padding(padding: const EdgeInsets.only(right: 8), child: InkWell(borderRadius: BorderRadius.circular(14), onTap: () async { await q.$3(); refresh(); },
      child: Container(width: 88, decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF2A2412), Color(0xFF151A26)]), border: Border.all(color: kGold.withValues(alpha: .55))),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [SizedBox(height: 30, child: Center(child: q.$1)), const SizedBox(height: 6), Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: FittedBox(fit: BoxFit.scaleDown, child: Text(L.t(q.$2), textAlign: TextAlign.center, maxLines: 1, style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700))))]))))]));
  }
  Widget _tasks(BuildContext c, Map tk) { final rows = [(Icons.check_box_outlined, kOrange, 'Follow-ups', tk['followups'] ?? 0, 0), (Icons.location_on_outlined, kBlue, 'Site Visits', tk['visits'] ?? 0, 1), (Icons.call, kGreen, 'Call Back', tk['callbacks'] ?? 0, 2), (Icons.warning_amber_rounded, kRed, 'Overdue Tasks', tk['overdue'] ?? 0, 3)];
    return Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(18), border: Border.all(color: kGold.withValues(alpha: .4))), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      InkWell(onTap: () => widget.app.go(2), child: Row(children: [const Icon(Icons.event_note, color: kGold), const SizedBox(width: 6), Expanded(child: Text("${L.t("Today's Tasks")} (${tk['total'] ?? 0})", style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))), const Icon(Icons.arrow_forward, color: kGold, size: 18)])),
      const SizedBox(height: 6),
      for (final r in rows) InkWell(onTap: () { SalesTasks.startTab = r.$5; widget.app.go(2); }, child: Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(children: [Icon(r.$1, color: r.$2, size: 20), const SizedBox(width: 10), Expanded(child: Text(L.t(r.$3), style: const TextStyle(fontSize: 14.5))), countPill(r.$4, r.$2), const Icon(Icons.chevron_right, color: Colors.white54)])))]));
  }
  Widget _perf(IconData ic, Color col, String v, String l, Future<void> Function() on) => InkWell(borderRadius: BorderRadius.circular(14), onTap: () async { await on(); refresh(); }, child: Container(padding: const EdgeInsets.all(8), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(14), border: Border.all(color: kLine)), child: Row(children: [
    Container(width: 36, height: 36, decoration: BoxDecoration(color: col, borderRadius: BorderRadius.circular(10)), child: Icon(ic, color: Colors.white, size: 20)), const SizedBox(width: 8),
    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [FittedBox(fit: BoxFit.scaleDown, child: Text(v, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900))), Text(L.t(l), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11.5, color: kMuted))]))])));
}
String initials(String n) => n.trim().split(RegExp(r'\s+')).where((x) => x.isNotEmpty).map((x) => x[0]).take(2).join().toUpperCase();

/// Lead pipeline funnel (Enquiries → Qualified → Site visits → Negotiation → Bookings).
Map<String, int> funnelCounts(Map dash) {
  final m = <String, int>{for (final f in (dash['funnel'] as List? ?? [])) '${f['status']}': (f['n'] as num).toInt()}; int n(List<String> k) => k.fold(0, (a, x) => a + (m[x] ?? 0));
  final total = m.values.fold(0, (a, b) => a + b);
  return {'Enquiries': total, 'Qualified': total - n(['new', 'lost', 'cold']), 'Site Visits': n(['ready_to_visit', 'visit_done', 'negotiation', 'booked']), 'Negotiation': n(['negotiation', 'booked']), 'Bookings': n(['booked'])};
}
Widget pipelineCard(BuildContext c, Map dash, {String title = 'Lead Pipeline'}) {
  final f = funnelCounts(dash); final cols = [const Color(0xFF2F80ED), const Color(0xFF14B8A6), const Color(0xFFF5B301), kOrange, kRed];
  return Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(18), border: Border.all(color: kGold.withValues(alpha: .4))), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    InkWell(onTap: () => open(c, const SalesLeadList(title: 'All Leads', query: 'tab=')), child: Row(children: [const Icon(Icons.filter_alt, color: kGold), const SizedBox(width: 6), Expanded(child: Text(L.t(title), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))), const Icon(Icons.arrow_forward, color: kGold, size: 18)])), const SizedBox(height: 8),
    for (final (i, e) in f.entries.indexed) InkWell(key: ValueKey('funnel_$i'), borderRadius: BorderRadius.circular(8), onTap: () => open(c, SalesLeadList(title: e.key, query: kStageQuery[e.key] ?? 'tab=')), child: Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Row(children: [
      SizedBox(width: 132, child: Center(child: ClipPath(clipper: _Trap(), child: Container(width: 132.0 - i * 20, height: 25, alignment: Alignment.center, color: cols[i], child: Text('${e.value}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15)))))),
      const SizedBox(width: 8), Expanded(child: Text(L.t(e.key), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13))), const Icon(Icons.chevron_right, color: Colors.white38, size: 18)])))]));
}
/// Funnel stage → lead list filter (backend: crm/leads?stage=…).
const kStageQuery = {'Enquiries': 'tab=', 'Qualified': 'tab=&stage=qualified', 'Site Visits': 'tab=&stage=visits', 'Negotiation': 'tab=&stage=negotiation', 'Bookings': 'tab=&stage=booked'};

/// Any filtered list of leads in the Sales look (funnel stage, team member, lead source, WhatsApp …).
class SalesLeadList extends StatefulWidget { final String title; final String query; const SalesLeadList({super.key, required this.title, required this.query}); @override State<SalesLeadList> createState() => _SalesLeadListS(); }
class _SalesLeadListS extends State<SalesLeadList> {
  int k = 0;
  @override Widget build(BuildContext c) => Theme(data: salesTheme(c), child: Scaffold(appBar: AppBar(title: Text(L.t(widget.title), style: const TextStyle(fontWeight: FontWeight.w800))),
    body: Loader<List>(key: ValueKey('${widget.query}$k'), load: () async => List.from(await Api.I.get('/crm/leads?${widget.query}')), builder: (c, list, _) => list.isEmpty
      ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('No leads here'), style: const TextStyle(color: kMuted)))])
      : ListView.separated(padding: const EdgeInsets.fromLTRB(12, 10, 12, 30), itemCount: list.length + 1, separatorBuilder: (_, __) => const SizedBox(height: 8),
          itemBuilder: (c, i) => i == 0 ? Text('${list.length} ${L.t('leads')}', style: const TextStyle(color: kMuted)) : leadTile(c, Map.from(list[i - 1]), () => setState(() => k++))))));
}

/// Pick a lead (search by name / mobile), then do something with it (e.g. WhatsApp call).
Future<void> pickLead(BuildContext c, String title, Future<dynamic> Function(Map l) then) async {
  final l = await showModalBottomSheet<Map>(context: c, isScrollControlled: true, backgroundColor: kCard, builder: (s) => _LeadPicker(title: title));
  if (l != null && c.mounted) await then(l);
}
class _LeadPicker extends StatefulWidget { final String title; const _LeadPicker({required this.title}); @override State<_LeadPicker> createState() => _LeadPickerS(); }
class _LeadPickerS extends State<_LeadPicker> {
  String q = '';
  @override Widget build(BuildContext c) => Theme(data: salesTheme(c), child: DraggableScrollableSheet(expand: false, initialChildSize: .85, builder: (s, sc) => Column(children: [
    Padding(padding: const EdgeInsets.fromLTRB(14, 14, 14, 6), child: Row(children: [waLogo(size: 28), const SizedBox(width: 8), Expanded(child: Text(L.t(widget.title), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)))])),
    Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: TextField(autofocus: false, textInputAction: TextInputAction.search, decoration: InputDecoration(isDense: true, prefixIcon: const Icon(Icons.search), hintText: L.t('Search lead (name / mobile)')), onChanged: (v) { final t = v.trim(); Future.delayed(const Duration(milliseconds: 350), () { if (mounted && t == v.trim()) setState(() => q = t); }); })),
    Expanded(child: Loader<List>(key: ValueKey(q), load: () async => List.from(await Api.I.get('/crm/leads?tab=open&limit=60${q.isEmpty ? '' : '&q=${Uri.encodeComponent(q)}'}')), builder: (c, list, _) => ListView(controller: sc, padding: const EdgeInsets.all(10), children: [
      if (list.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Center(child: Text(L.t('No leads here'), style: const TextStyle(color: kMuted)))),
      for (final x in list) ListTile(leading: CircleAvatar(backgroundColor: kGold, child: Text(initials('${x['name']}'), style: const TextStyle(color: Colors.black, fontWeight: FontWeight.w900))),
        title: Text('${x['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text('+91 ${x['phone']}${x['project'] != null ? ' · ${x['project']}' : ''}', maxLines: 1, overflow: TextOverflow.ellipsis),
        trailing: SizedBox(width: 96, child: Align(alignment: Alignment.centerRight, child: waBadge(c, Map.from(x), dark: true))), onTap: () => Navigator.pop(c, Map.from(x)))])))])));
}

class _Trap extends CustomClipper<Path> { @override Path getClip(Size s) => Path()..moveTo(0, 0)..lineTo(s.width, 0)..lineTo(s.width - 8, s.height)..lineTo(8, s.height)..close(); @override bool shouldReclip(_) => false; }

ImageProvider? projCover(Map p) { final a = projArt('${p['name']}'); return p['cover_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['cover_file_id']}')) as ImageProvider : (a != null ? AssetImage(a) : null); }
ImageProvider? projLogo(Map p) => p['logo_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['logo_file_id']}')) : null;
String typeLabel(dynamic t) => {'apartment': 'Residential', 'row_house': 'Residential', 'plot': 'Plots', 'mixed': 'Residential + Commercial', 'commercial': 'Commercial', 'industrial': 'Industrial', 'farm_land': 'Farm land'}['$t'] ?? 'Project';
Widget projectMini(BuildContext c, Map p, VoidCallback on) {
  final total = (p['total'] as num?)?.toInt() ?? 0, booked = ((p['booked'] as num?) ?? 0).toInt() + ((p['sold'] as num?) ?? 0).toInt(), avail = (p['available'] as num?)?.toInt() ?? 0; final pc = total == 0 ? 0.0 : booked / total; final img = projCover(p);
  return InkWell(onTap: on, child: Container(width: 300, margin: const EdgeInsets.only(right: 10), padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(18), border: Border.all(color: kLine)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [ClipRRect(borderRadius: BorderRadius.circular(12), child: Container(width: 104, height: 84, color: kCard2, child: img == null ? const Icon(Icons.apartment, color: kGold) : Image(image: img, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const Icon(Icons.apartment, color: kGold)))),
      const SizedBox(width: 10), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${p['name']}', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
        if (p['location'] != null) Row(children: [const Icon(Icons.location_on, size: 13, color: kGold), Flexible(child: Text(' ${p['location']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: kMuted)))]),
        const SizedBox(height: 5), Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 2), decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), border: Border.all(color: kGold), color: kGold.withValues(alpha: .12)), child: Text(L.t(typeLabel(p['crm_type'])), style: const TextStyle(color: kGold, fontSize: 11.5, fontWeight: FontWeight.w700)))]))]),
    const Spacer(),
    Row(children: [Expanded(child: _mini(Icons.home_outlined, 'Total', total)), Expanded(child: _mini(Icons.check_box_outlined, 'Booked', booked)), Expanded(child: _mini(Icons.layers_outlined, 'Available', avail))]),
    const SizedBox(height: 6), Row(children: [Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: pc, minHeight: 7, backgroundColor: Colors.white12, color: kGold))), const SizedBox(width: 8), Text('${(pc * 100).round()}%', style: const TextStyle(fontWeight: FontWeight.w800))])])));
}
Widget _mini(IconData ic, String l, int v) => Row(children: [Icon(ic, size: 16, color: kGold), const SizedBox(width: 4), Flexible(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(l), style: const TextStyle(fontSize: 10.5, color: kMuted)), Text('$v', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14))]))]);

/* ======================================================================== leads */
class SalesLeads extends StatefulWidget { const SalesLeads({super.key}); @override State<SalesLeads> createState() => _SalesLeadsS(); }
class _SalesLeadsS extends State<SalesLeads> {
  String tab = ''; String q = ''; int k = 0; final qc = TextEditingController(); Future? kpi;
  @override Widget build(BuildContext c) {
    final chips = {'': 'All Leads', 'mine': 'My Leads', 'today_visit': 'Today Visit', 'pending': 'Overdue', 'new': 'Fresh', 'hot': 'Hot', 'warm': 'Warm', 'cold': 'Cold', 'wa_yes': 'WhatsApp ✓', 'wa_no': 'No WhatsApp', 'booked': 'Booked'};
    final status = ['new', 'warm', 'cold', 'booked'].contains(tab) ? tab : null; final wa = tab == 'wa_yes' ? 'yes' : tab == 'wa_no' ? 'no' : null; final t2 = status == null && wa == null ? tab : '';
    final path = '/crm/leads?tab=$t2${status != null ? '&status=$status' : ''}${wa != null ? '&wa=$wa' : ''}${q.isNotEmpty ? '&q=${Uri.encodeComponent(q)}' : ''}';
    return Scaffold(
      appBar: AppBar(automaticallyImplyLeading: false, title: Text(L.t('Leads'), style: const TextStyle(fontWeight: FontWeight.w800)), leading: IconButton(icon: const Icon(Icons.menu), onPressed: () => Scaffold.of(c).openDrawer())),
      floatingActionButton: FloatingActionButton(heroTag: 'sl_add', onPressed: () async { await open(c, const NewLeadPage()); setState(() => k++); }, child: const Icon(Icons.add, size: 30)),
      body: Column(children: [
        FutureBuilder(future: kpi ??= Future.wait([Api.I.get('/crm/insights'), Api.I.get('/crm/dashboard')]), builder: (c, s) { final ins = s.data is List ? Map.from((s.data as List)[0]) : {}; final dash = s.data is List ? Map.from((s.data as List)[1]) : {}; final ov = Map.from(ins['overview'] ?? {});
          Widget t(IconData ic, String l, dynamic v, Color col, String go) => Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: InkWell(onTap: () => setState(() => tab = go), child: Container(padding: const EdgeInsets.fromLTRB(8, 8, 4, 8), decoration: glow(col, r: 14),
            child: Row(children: [Icon(ic, color: col, size: 24), const SizedBox(width: 6), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(L.t(l), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5)), FittedBox(fit: BoxFit.scaleDown, child: Text('${v ?? '–'}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)))]))])))));
          return Padding(padding: const EdgeInsets.fromLTRB(9, 4, 9, 6), child: Row(children: [t(Icons.groups, 'Total Leads', ov['total'], kBlue, ''), t(Icons.event_available, 'Today Visit', (dash['visits'] ?? {})['today'], kGreen, 'today_visit'), t(Icons.hourglass_bottom, 'Pending', (dash['leads'] ?? {})['followups_pending'], kGold, 'pending'), t(Icons.handshake, 'Booked', ov['booked'], kPurple, 'booked')]));
        }),
        Padding(padding: const EdgeInsets.fromLTRB(12, 2, 12, 6), child: TextField(controller: qc, textInputAction: TextInputAction.search, decoration: InputDecoration(isDense: true, prefixIcon: const Icon(Icons.search), hintText: L.t('Search lead (name / mobile)'), suffixIcon: q.isEmpty ? null : IconButton(icon: const Icon(Icons.close), onPressed: () { qc.clear(); setState(() => q = ''); })), onSubmitted: (v) => setState(() => q = v.trim()))),
        SizedBox(height: 44, child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 10), children: [for (final e in chips.entries) Padding(padding: const EdgeInsets.only(right: 6), child: ChoiceChip(showCheckmark: false, avatar: e.key == 'wa_yes' ? waIcon(size: 16, color: tab == e.key ? Colors.black : kWaGreen) : null, label: Text(L.t(e.value), style: TextStyle(color: tab == e.key ? Colors.black : Colors.white, fontWeight: FontWeight.w700)), selected: tab == e.key, onSelected: (_) => setState(() => tab = e.key)))])),
        Expanded(child: Loader<List>(key: ValueKey('$path$k'), load: () async => List.from(await Api.I.get(path)), builder: (c, list, _) => list.isEmpty
          ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('No leads here'), style: const TextStyle(color: kMuted)))])
          : ListView.separated(padding: const EdgeInsets.fromLTRB(12, 6, 12, 90), itemCount: list.length, separatorBuilder: (_, __) => const SizedBox(height: 8), itemBuilder: (c, i) => leadTile(c, Map.from(list[i]), () => setState(() => k++))))),
      ]));
  }
}
Color leadColor(String s) => {'new': kGreen, 'very_interested': kRed, 'warm': kOrange, 'cold': kBlue, 'in_followup': kPurple, 'ready_to_visit': kGold, 'visit_done': const Color(0xFF14B8A6), 'negotiation': kRed, 'booked': kGreen, 'lost': Colors.grey}[s] ?? kMuted;
String leadLabel(String s) => {'new': 'Fresh', 'very_interested': 'Hot', 'warm': 'Warm', 'cold': 'Cold', 'in_followup': 'In Progress', 'ready_to_visit': 'Ready to visit', 'visit_done': 'Visit done', 'negotiation': 'Negotiation', 'booked': 'Booked', 'lost': 'Lost'}[s] ?? s;
Widget statusPill(String s) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: leadColor(s), borderRadius: BorderRadius.circular(8)), child: Row(mainAxisSize: MainAxisSize.min, children: [if (s == 'very_interested') const Icon(Icons.star, size: 11, color: Colors.white), Text(L.t(leadLabel(s)), style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w800))]));
Widget leadTile(BuildContext c, Map l, VoidCallback changed) => InkWell(borderRadius: BorderRadius.circular(16), onTap: () async { await open(c, LeadPage(id: l['id'] as int)); changed(); },
  child: Container(padding: const EdgeInsets.fromLTRB(10, 10, 8, 10), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(16), border: Border.all(color: kLine)), child: Row(children: [
    Container(width: 44, height: 44, decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Color(0xFFF7C948), kGold2])), child: const Icon(Icons.person, color: Color(0xFF3A2A00), size: 28)), const SizedBox(width: 10),
    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${l['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
      Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, runSpacing: 2, children: [Text('+91 ${l['phone']}', style: const TextStyle(color: kMuted, fontSize: 12.5)), waBadge(c, l, changed: changed, dark: true)]),
      if (l['project'] != null) Row(children: [const Icon(Icons.home_work, size: 13, color: kRed), Flexible(child: Text(' ${l['project']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12)))])])),
    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [statusPill('${l['status']}'), const SizedBox(height: 4), Text(ago(l['last_activity_at'] ?? l['created_at']), style: const TextStyle(color: kMuted, fontSize: 11.5)), const SizedBox(height: 4),
      Row(mainAxisSize: MainAxisSize.min, children: [
        _round(waIcon(size: 18), kWaGreen, () => waShareSheet(c, l), tip: 'WhatsApp message'), const SizedBox(width: 5),
        _round(Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [waIcon(size: 18), const Positioned(right: -5, bottom: -5, child: CircleAvatar(radius: 6, backgroundColor: Colors.white, child: Icon(Icons.call, size: 8, color: Color(0xFF0E7C3A))))]), const Color(0xFF0E7C3A), () async { if (await waCall(c, l) == true) changed(); }, tip: 'WhatsApp call'), const SizedBox(width: 5),
        _round(const Icon(Icons.call, size: 17, color: Colors.white), kBlue, () async { if (await callAndFollowUp(c, l) == true) changed(); }, tip: 'Phone call')])])])));
Widget _round(Widget icon, Color col, VoidCallback on, {String? tip}) { final w = InkWell(customBorder: const CircleBorder(), onTap: on, child: Container(width: 34, height: 34, alignment: Alignment.center, decoration: BoxDecoration(color: col, shape: BoxShape.circle), child: icon));
  return tip == null ? w : Tooltip(message: L.t(tip), child: w); }

/* ======================================================================== tasks */
class SalesTasks extends StatefulWidget { static int startTab = 0; final SalesAppState app; const SalesTasks({super.key, required this.app}); @override State<SalesTasks> createState() => _SalesTasksS(); }
class _SalesTasksS extends State<SalesTasks> with SingleTickerProviderStateMixin {
  late final TabController tc = TabController(length: 4, vsync: this, initialIndex: SalesTasks.startTab.clamp(0, 3)); int k = 0;
  @override void didUpdateWidget(SalesTasks o) { super.didUpdateWidget(o); if (tc.index != SalesTasks.startTab) tc.animateTo(SalesTasks.startTab.clamp(0, 3)); }
  @override void dispose() { tc.dispose(); super.dispose(); }
  @override Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(title: Text(L.t("Today's Tasks"), style: const TextStyle(fontWeight: FontWeight.w800)), leading: IconButton(icon: const Icon(Icons.menu), onPressed: () => Scaffold.of(c).openDrawer()),
      bottom: TabBar(controller: tc, isScrollable: true, indicatorColor: kGold, labelColor: kGold, unselectedLabelColor: Colors.white70, onTap: (n) => SalesTasks.startTab = n, tabs: [Tab(text: L.t('Follow-ups')), Tab(text: L.t('Site Visits')), Tab(text: L.t('Call Back')), Tab(text: L.t('Overdue'))])),
    body: TabBarView(controller: tc, children: [_leads(c, 'today'), const SalesVisitsBody(tab: 'today'), _leads(c, 'callback'), _leads(c, 'pending')]));
  Widget _leads(BuildContext c, String tab) => Loader<List>(key: ValueKey('$tab$k'), load: () async => List.from(await Api.I.get('/crm/leads?tab=$tab')), builder: (c, list, _) => list.isEmpty
    ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('Nothing pending here ✓'), style: const TextStyle(color: kMuted)))])
    : ListView.separated(padding: const EdgeInsets.all(12), itemCount: list.length, separatorBuilder: (_, __) => const SizedBox(height: 8), itemBuilder: (c, i) => leadTile(c, Map.from(list[i]), () => setState(() => k++))));
}

/* ======================================================================== site visits with check-in */
class SalesVisits extends StatelessWidget { const SalesVisits({super.key});
  @override Widget build(BuildContext c) => Theme(data: salesTheme(c), child: DefaultTabController(length: 3, child: Scaffold(
    appBar: AppBar(title: Text(L.t('Site Visits'), style: const TextStyle(fontWeight: FontWeight.w800)), bottom: TabBar(indicatorColor: kGold, labelColor: kGold, unselectedLabelColor: Colors.white70, tabs: [Tab(text: L.t('Today')), Tab(text: L.t('Upcoming')), Tab(text: L.t('Completed'))])),
    floatingActionButton: FloatingActionButton(heroTag: 'sv_add', onPressed: () => open(c, const VisitFormPage()), child: const Icon(Icons.add)),
    body: const TabBarView(children: [SalesVisitsBody(tab: 'today'), SalesVisitsBody(tab: 'later'), SalesVisitsBody(tab: 'completed')]))));
}
class SalesVisitsBody extends StatefulWidget { final String tab; const SalesVisitsBody({super.key, required this.tab}); @override State<SalesVisitsBody> createState() => _SVB(); }
class _SVB extends State<SalesVisitsBody> {
  int k = 0;
  Future<void> checkin(BuildContext c, Map v) async {
    final p = await Tracker.accurate(maxWait: const Duration(seconds: 8));
    try { await Api.I.post('/crm/visits/${v['id']}/checkin', {if (p != null) 'latitude': p.latitude, if (p != null) 'longitude': p.longitude}); if (c.mounted) toast(c, L.t('Checked in ✓')); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
  }
  Future<void> outcome(BuildContext c, Map v) async {
    final o = await showModalBottomSheet<String>(context: c, builder: (s) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [Padding(padding: const EdgeInsets.all(12), child: Text(L.t('How was the visit?'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
      for (final e in {'done_good': 'Visit done – good client', 'warm': 'Warm', 'cold': 'Cold', 'not_interested': 'Not interested', 'cancelled': 'Cancelled'}.entries) ListTile(title: Text(L.t(e.value)), onTap: () => Navigator.pop(s, e.key))])));
    if (o == null || !c.mounted) return; final r = await askReason(c, title: L.t('Remark'), hint: L.t('What did the customer say?'), icon: Icons.location_on_outlined, required: false); if (r == null || !c.mounted) return;
    try { await Api.I.patch('/crm/visits/${v['id']}', {'status': o, if (r.isNotEmpty) 'remark': r}); if (c.mounted) toast(c, L.t('Visit updated')); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) => Loader<List>(key: ValueKey('${widget.tab}$k'), load: () async => List.from(await Api.I.get('/crm/visits?tab=${widget.tab}')), builder: (c, list, _) => list.isEmpty
    ? ListView(children: [const SizedBox(height: 80), Center(child: Text(L.t('No site visits here'), style: const TextStyle(color: kMuted)))])
    : ListView.separated(padding: const EdgeInsets.fromLTRB(12, 12, 12, 90), itemCount: list.length, separatorBuilder: (_, __) => const SizedBox(height: 8), itemBuilder: (c, i) { final v = Map.from(list[i]); final sched = v['status'] == 'scheduled';
      return Container(padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(16), border: Border.all(color: kLine)), child: Row(children: [
        Container(width: 42, height: 42, decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Color(0xFFF7C948), kGold2])), child: const Icon(Icons.person, color: Color(0xFF3A2A00))), const SizedBox(width: 10),
        Expanded(child: InkWell(onTap: () => open(c, LeadPage(id: v['lead_id'] as int)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${v['lead_name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
          Row(children: [const Icon(Icons.home_work, size: 13, color: kBlue), Flexible(child: Text(' ${v['project'] ?? '—'}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: kMuted)))]),
          Row(children: [const Icon(Icons.schedule, size: 13, color: kGold), Text(' ${DateFormat(widget.tab == 'today' ? 'hh:mm a' : 'd MMM, hh:mm a').format(DateTime.parse('${v['visit_at']}').toLocal())}', style: const TextStyle(fontSize: 12))]),
          if (v['checkin_at'] != null) Text('✓ ${L.t('Checked in')} ${DateFormat('hh:mm a').format(DateTime.parse('${v['checkin_at']}').toLocal())}', style: const TextStyle(color: kGreen, fontSize: 11.5))]))),
        if (!sched) statusPill(v['status'] == 'done_good' ? 'visit_done' : '${v['status']}')
        else if (v['checkin_at'] == null) FilledButton(style: FilledButton.styleFrom(backgroundColor: kGold, foregroundColor: Colors.black, padding: const EdgeInsets.symmetric(horizontal: 12), minimumSize: const Size(0, 36)), onPressed: () => checkin(c, v), child: Text(L.t('Check-in'), style: const TextStyle(fontWeight: FontWeight.w800)))
        else OutlinedButton(style: OutlinedButton.styleFrom(foregroundColor: kGold, side: const BorderSide(color: kGold), minimumSize: const Size(0, 36)), onPressed: () => outcome(c, v), child: Text(L.t('Update')))]));
    }));
}

/* ======================================================================== projects (with logo / photo upload) */
class SalesProjects extends StatefulWidget { final SalesAppState app; const SalesProjects({super.key, required this.app}); @override State<SalesProjects> createState() => _SalesProjectsS(); }
class _SalesProjectsS extends State<SalesProjects> {
  int k = 0;
  Future<void> setImage(BuildContext c, Map p, String kind) async {
    final x = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 85, maxWidth: kind == 'logo' ? 800 : 1800); if (x == null) return;
    try { await Api.I.upload('/crm/projects/${p['id']}/files', File(x.path), fields: {'kind': kind}); if (c.mounted) toast(c, kind == 'logo' ? L.t('Logo saved ✓') : L.t('Photo saved ✓')); setState(() => k++); } catch (e) { if (c.mounted) toast(c, e.toString(), error: true); }
  }
  @override Widget build(BuildContext c) { final manage = widget.app.has('crm.inventory.manage');
    return Scaffold(appBar: AppBar(title: Text(L.t('Projects & Inventory'), style: const TextStyle(fontWeight: FontWeight.w800)), leading: IconButton(icon: const Icon(Icons.menu), onPressed: () => Scaffold.of(c).openDrawer())),
      body: Loader<Map>(key: ValueKey(k), load: () async => Map.from(await Api.I.get('/crm/dashboard')), builder: (c, d, _) { final ps = List<Map>.from((d['units'] as List? ?? []).map((x) => Map.from(x)));
        return ListView(padding: const EdgeInsets.fromLTRB(12, 8, 12, 30), children: [
          if (ps.isEmpty) Padding(padding: const EdgeInsets.all(40), child: Center(child: Text(L.t('No project with units yet'), style: const TextStyle(color: kMuted)))),
          for (final p in ps) Padding(padding: const EdgeInsets.only(bottom: 12), child: _card(c, p, manage))]); }));
  }
  Widget _card(BuildContext c, Map p, bool manage) {
    final total = (p['total'] as num?)?.toInt() ?? 0, booked = ((p['booked'] as num?) ?? 0).toInt() + ((p['sold'] as num?) ?? 0).toInt(), avail = (p['available'] as num?)?.toInt() ?? 0; final pc = total == 0 ? 0.0 : booked / total; final img = projCover(p), logo = projLogo(p);
    return Container(clipBehavior: Clip.antiAlias, decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(18), border: Border.all(color: kLine)), child: InkWell(onTap: () => open(c, UnitsPage(type: '', projects: [p], start: p['id'] as int)), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(height: 150, child: Stack(fit: StackFit.expand, children: [img == null ? Container(decoration: const BoxDecoration(gradient: LinearGradient(colors: [kCard2, Color(0xFF3A2A00)]))) : Image(image: img, fit: BoxFit.cover, errorBuilder: (_, __, ___) => Container(color: kCard2)),
        const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.transparent, Color(0xCC070E1C)]))),
        Positioned(left: 10, bottom: 10, child: Container(height: 46, constraints: const BoxConstraints(minWidth: 46, maxWidth: 150), padding: const EdgeInsets.all(5), decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
          child: logo != null ? Image(image: logo, fit: BoxFit.contain, errorBuilder: (_, __, ___) => const Icon(Icons.apartment, color: kGold2)) : const Icon(Icons.apartment, color: kGold2))),
        if (manage) Positioned(right: 6, top: 6, child: PopupMenuButton<String>(icon: Container(padding: const EdgeInsets.all(6), decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle), child: const Icon(Icons.photo_camera, color: Colors.white, size: 20)), onSelected: (v) => setImage(c, p, v),
          itemBuilder: (_) => [PopupMenuItem(value: 'logo', child: Text(L.t('Upload / change logo'))), PopupMenuItem(value: 'cover', child: Text(L.t('Upload / change project photo')))]))])),
      Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Expanded(child: Text('${p['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18))), Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 2), decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), border: Border.all(color: kGold)), child: Text(L.t(typeLabel(p['crm_type'])), style: const TextStyle(color: kGold, fontSize: 11.5, fontWeight: FontWeight.w700)))]),
        if (p['location'] != null) Row(children: [const Icon(Icons.location_on, size: 14, color: kGold), Flexible(child: Text(' ${p['location']}', style: const TextStyle(color: kMuted, fontSize: 12.5)))]),
        const SizedBox(height: 10), Row(children: [Expanded(child: _mini(Icons.home_outlined, 'Total', total)), Expanded(child: _mini(Icons.check_box_outlined, 'Booked', booked)), Expanded(child: _mini(Icons.layers_outlined, 'Available', avail))]),
        const SizedBox(height: 8), Row(children: [Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: pc, minHeight: 8, backgroundColor: Colors.white12, color: kGold))), const SizedBox(width: 8), Text('${(pc * 100).round()}%', style: const TextStyle(fontWeight: FontWeight.w800))])]))])));
  }
}

/* ======================================================================== reports */
class SalesReports extends StatefulWidget { const SalesReports({super.key}); @override State<SalesReports> createState() => _SalesReportsS(); }
class _SalesReportsS extends State<SalesReports> {
  String tab = 'sales';
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Reports'), style: const TextStyle(fontWeight: FontWeight.w800)), leading: IconButton(icon: const Icon(Icons.menu), onPressed: () => Scaffold.of(c).openDrawer())),
    body: Loader<List>(load: () async => [await Api.I.get('/crm/insights'), await Api.I.get('/crm/dashboard')], builder: (c, d, _) { final ins = Map.from(d[0]), dash = Map.from(d[1]); final mo = Map.from(ins['month'] ?? {}), ov = Map.from(ins['overview'] ?? {}); final wk = List<Map>.from((ins['weekly'] as List? ?? []).map((x) => Map.from(x)));
      return ListView(padding: const EdgeInsets.fromLTRB(12, 6, 12, 30), children: [
        Container(padding: const EdgeInsets.all(4), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(14), border: Border.all(color: kLine)), child: Row(children: [for (final e in {'sales': 'Sales', 'team': 'Team', 'projects': 'Projects', 'activity': 'Activity'}.entries)
          Expanded(child: InkWell(onTap: () => setState(() => tab = e.key), child: Container(padding: const EdgeInsets.symmetric(vertical: 9), alignment: Alignment.center, decoration: tab == e.key ? BoxDecoration(color: kGold, borderRadius: BorderRadius.circular(10)) : null, child: Text(L.t(e.value), style: TextStyle(fontWeight: FontWeight.w800, color: tab == e.key ? Colors.black : Colors.white70)))))])),
        Align(alignment: Alignment.centerRight, child: Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(border: Border.all(color: kLine), borderRadius: BorderRadius.circular(10)), child: Text(L.t('This Month'), style: const TextStyle(fontWeight: FontWeight.w700))))),
        if (tab == 'sales') ...[
          Container(height: 220, padding: const EdgeInsets.fromLTRB(8, 14, 12, 8), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(18), border: Border.all(color: kLine)), child: CustomPaint(painter: _Chart(wk), child: const SizedBox.expand())),
          Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [_legend(kGold, 'Leads (bars)'), const SizedBox(width: 14), _legend(Colors.white, 'Bookings (line)')])),
          Row(children: [_box('${ov['total'] ?? 0}', 'Total Leads', on: () => open(c, const SalesLeadList(title: 'All Leads', query: 'tab='))), _box('${mo['visits'] ?? 0}', 'Site Visits', on: () => open(c, const SalesVisits())),
            _box(crs(mo['value']), 'Booking Value', on: () => open(c, const BookingsPage())), _box('${mo['bookings'] ?? 0}', 'Bookings', on: () => open(c, const BookingsPage()))])],
        if (tab == 'team') ...[if ((dash['team'] as List? ?? []).isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(L.t('Team report is for sales heads'), style: const TextStyle(color: kMuted))),
          for (final t in (dash['team'] as List? ?? [])) Padding(padding: const EdgeInsets.only(bottom: 8), child: InkWell(borderRadius: BorderRadius.circular(14), onTap: () => open(c, SalesLeadList(title: '${t['name']}', query: 'tab=&owner=${t['id']}')), child: Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(14), border: Border.all(color: kLine)), child: Row(children: [
            CircleAvatar(backgroundColor: kGold, child: Text(initials('${t['name']}'), style: const TextStyle(color: Colors.black, fontWeight: FontWeight.w900))), const SizedBox(width: 10), Expanded(child: Text('${t['name']}', style: const TextStyle(fontWeight: FontWeight.w800))),
            _stat('${t['open']}', 'Open'), _stat('${t['calls']}', 'Calls'), _stat('${t['visits']}', 'Visits'), _stat('${t['bookings']}', 'Booked')]))))],
        if (tab == 'projects') for (final p in (dash['units'] as List? ?? [])) Padding(padding: const EdgeInsets.only(bottom: 10), child: SizedBox(height: 178, child: projectMini(c, Map.from(p), () => open(c, UnitsPage(type: '', projects: [Map.from(p)], start: (p as Map)['id'] as int))))),
        if (tab == 'activity') ...[pipelineCard(c, dash, title: 'Sales Pipeline'), const SizedBox(height: 10),
          Row(children: [_box('${ins['conversion_pct'] ?? 0}%', 'Conversion Rate', big: true, on: () => open(c, const SalesLeadList(title: 'Bookings', query: 'tab=&stage=booked'))), _box('${ins['avg_closing_days'] ?? 0} ${L.t('Days')}', 'Avg. Closing Time', big: true, on: () => open(c, const BookingsPage()))]),
          const SizedBox(height: 10), for (final s in (dash['sources'] as List? ?? [])) ListTile(dense: true, title: Text('${s['source']}'), trailing: Text('${s['n']} ${L.t('leads')} · ${s['booked']} ${L.t('booked')}'), onTap: () => open(c, SalesLeadList(title: '${s['source']}', query: 'tab=&source=${Uri.encodeComponent('${s['source']}')}')))],
      ]); }));
  Widget _legend(Color c, String t) => Row(children: [Container(width: 10, height: 10, color: c), const SizedBox(width: 4), Text(L.t(t), style: const TextStyle(fontSize: 11, color: kMuted))]);
  Widget _box(String v, String l, {bool big = false, VoidCallback? on}) => Expanded(child: InkWell(borderRadius: BorderRadius.circular(14), onTap: on, child: Container(margin: const EdgeInsets.symmetric(horizontal: 3), padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4), decoration: BoxDecoration(color: kCard, borderRadius: BorderRadius.circular(14), border: Border.all(color: kGold.withValues(alpha: .45))),
    child: Column(children: [FittedBox(fit: BoxFit.scaleDown, child: Text(v, style: TextStyle(fontSize: big ? 24 : 18, fontWeight: FontWeight.w900, color: big ? kGold : Colors.white))), Text(L.t(l), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, color: kMuted))]))));
  Widget _stat(String v, String l) => Padding(padding: const EdgeInsets.only(left: 10), child: Column(children: [Text(v, style: const TextStyle(fontWeight: FontWeight.w900)), Text(L.t(l), style: const TextStyle(fontSize: 10, color: kMuted))]));
}
class _Chart extends CustomPainter {
  final List<Map> w; _Chart(this.w);
  @override void paint(Canvas cv, Size s) {
    if (w.isEmpty) return; const left = 26.0, bottom = 20.0; final h = s.height - bottom, wd = s.width - left;
    final maxV = math.max(5, w.fold<int>(0, (a, x) => math.max(a, math.max((x['leads'] as num).toInt(), (x['bookings'] as num).toInt() * 4)))).toDouble();
    final grid = Paint()..color = Colors.white12..strokeWidth = 1; final tp = TextPainter(textDirection: TextDirection.ltr);
    for (var i = 0; i <= 4; i++) { final y = h - h * i / 4; cv.drawLine(Offset(left, y), Offset(s.width, y), grid); tp.text = TextSpan(text: '${(maxV * i / 4).round()}', style: const TextStyle(color: Colors.white54, fontSize: 9)); tp.layout(); tp.paint(cv, Offset(0, y - 6)); }
    final step = wd / w.length; final bar = Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFF7C948), kGold2]).createShader(Rect.fromLTWH(0, 0, s.width, h));
    final pts = <Offset>[];
    for (var i = 0; i < w.length; i++) {
      final x = left + step * i + step * .25; final bh = h * (w[i]['leads'] as num) / maxV; cv.drawRRect(RRect.fromRectAndCorners(Rect.fromLTWH(x, h - bh, step * .5, bh), topLeft: const Radius.circular(4), topRight: const Radius.circular(4)), bar);
      pts.add(Offset(x + step * .25, h - h * ((w[i]['bookings'] as num) * 4) / maxV));
      tp.text = TextSpan(text: 'W${i + 1}', style: const TextStyle(color: Colors.white70, fontSize: 10)); tp.layout(); tp.paint(cv, Offset(x + step * .25 - tp.width / 2, h + 4));
    }
    final line = Paint()..color = Colors.white..strokeWidth = 2..style = PaintingStyle.stroke; final path = Path()..moveTo(pts.first.dx, pts.first.dy); for (final p in pts.skip(1)) { path.lineTo(p.dx, p.dy); } cv.drawPath(path, line);
    for (final p in pts) { cv.drawCircle(p, 4, Paint()..color = kGold); cv.drawCircle(p, 4, Paint()..color = Colors.white..style = PaintingStyle.stroke..strokeWidth = 1.5); }
  }
  @override bool shouldRepaint(covariant _Chart o) => o.w != w;
}

/* ======================================================================== more modules */
class SalesMore extends StatelessWidget { final SalesAppState app; const SalesMore({super.key, required this.app});
  @override Widget build(BuildContext c) {
    final items = <(IconData, String, Future<void> Function())>[(Icons.fingerprint, 'Punch In / Out', () async => app.hrms(0)), (Icons.calendar_month, 'My Attendance', () async => app.hrms(1)), (Icons.flight_takeoff, 'Leave', () async => app.hrms(2)),
      (Icons.chat, 'WhatsApp Call', () => pickLead(c, 'WhatsApp Call', (l) => waCall(c, l))), (Icons.mark_chat_read_outlined, 'Check WhatsApp', () => pickLead(c, 'Check WhatsApp', (l) => waCheck(c, l))), (Icons.phone_in_talk, 'Call Logs', () => open(c, app.has('crm.telecall') ? const TelecallPage() : const LeadsPage(tab: 'today'))), (Icons.event_available, 'Follow-ups', () async => app.go(2)), (Icons.receipt_long, 'Bookings', () => open(c, const BookingsPage())),
      (Icons.apartment, 'Inventory', () => open(c, const InventoryPage())), (Icons.groups, 'Customers & dues', () => open(c, const DuesPage())), (Icons.location_on, 'Site Visits', () => open(c, const SalesVisits())),
      (Icons.leaderboard, 'Team', () async => app.go(4)), (Icons.menu_book, 'Brochure', () async => app.go(3)), (Icons.exit_to_app, 'Back to HRMS', () async => app.widget.onExit())];
    return Scaffold(appBar: AppBar(title: Text(L.t('More Modules'), style: const TextStyle(fontWeight: FontWeight.w800)), leading: IconButton(icon: const Icon(Icons.menu), onPressed: () => Scaffold.of(c).openDrawer())),
      body: GridView.count(padding: const EdgeInsets.all(14), crossAxisCount: MediaQuery.of(c).size.width > 600 ? 4 : 3, mainAxisSpacing: 12, crossAxisSpacing: 12, children: [for (final it in items) InkWell(borderRadius: BorderRadius.circular(16), onTap: () async { await it.$3(); },
        child: Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1C2438), Color(0xFF111827)]), border: Border.all(color: kGold.withValues(alpha: .4))),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [it.$1 == Icons.chat ? waLogo(size: 36) : it.$1 == Icons.mark_chat_read_outlined ? waIcon(size: 34, color: kWaGreen) : Icon(it.$1, color: it.$1 == Icons.fingerprint ? kGreen : kGold, size: 34), const SizedBox(height: 8), Text(L.t(it.$2), textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13))])))]));
  }
}
