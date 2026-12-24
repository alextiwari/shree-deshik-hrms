import 'dart:async';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/updater.dart';
import 'home.dart';
import 'attendance.dart';
import 'leave.dart';
import 'money.dart';
import 'more.dart';
import 'admin.dart';
import 'owner.dart';
import '../core/lang.dart';
import 'shree.dart';
import 'extras.dart';
import 'mydetails.dart';
import 'crm.dart';
import 'crm_portal.dart';
import 'common.dart';
import 'loan_agent.dart';
import 'sales.dart';
import '../core/theme.dart';

class Shell extends StatefulWidget { const Shell({super.key}); @override State<Shell> createState() => ShellState(); }
class ShellState extends State<Shell> with WidgetsBindingObserver {
  int i = 0; String? sub; List realPerms = []; String role = ''; bool meReady = false;
  List get perms => RolePreview.active.value != null ? RolePreview.perms : realPerms;
  bool get showAdmin => perms.contains('*') || ['attendance.read', 'approvals.act', 'materials.read', 'employees.read', 'gps.view', 'visitors.manage', 'meetings.request', 'crm.campaigns'].any(perms.contains);
  bool get owner => RolePreview.active.value == null && ['founder', 'director'].contains(role);
  /// Sales CRM tab: anyone whose roles (main + extra) give sales / telecalling rights.
  bool get showCrm => perms.contains('*') || ['crm.leads.own', 'crm.leads.all', 'crm.telecall', 'crm.bookings', 'crm.receipts', 'crm.inventory'].any(perms.contains);
  Timer? _urgent; void _lang() { if (mounted) setState(() {}); }
  void _preview() { if (mounted) setState(() { i = 0; }); }
  @override void dispose() { _urgent?.cancel(); _rights?.cancel(); L.lang.removeListener(_lang); RolePreview.active.removeListener(_preview); WidgetsBinding.instance.removeObserver(this); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState st) { if (st == AppLifecycleState.paused) { AppLock.paused(); HelloShree.background(true); } if (st == AppLifecycleState.resumed) HelloShree.background(false);
    if (st == AppLifecycleState.resumed && mounted) { AppLock.resumed(context); Updater.check(context); Urgent.check(context); Celebration.check(context); LeaveNews.check(context); _refreshRights(); } }
  /// A right the Admin just gave or removed shows up without logging out (on opening the app, and every 5 minutes).
  Timer? _rights;
  Future<void> _refreshRights() async {
    try { final m = await Api.I.get('/auth/me'); if (!mounted || !meReady) return; final p = List<String>.from((m['permissions'] ?? []).map((x) => '$x')); final h = List<String>.from((m['menu_hidden'] ?? []).map((x) => '$x'));
      final old = realPerms.map((x) => '$x').toSet();
      if (old.length != p.length || !old.containsAll(p) || h.join() != myHidden.join()) setState(() { realPerms = p; RolePreview.refresh(List.of(p)); myHidden = h; }); } catch (_) {}
  }
  @override void initState() { super.initState(); _rights = Timer.periodic(const Duration(minutes: 5), (_) => _refreshRights()); L.lang.addListener(_lang); RolePreview.active.addListener(_preview); WidgetsBinding.instance.addObserver(this); WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) Future.delayed(const Duration(seconds: 2), () { if (mounted) { Updater.check(context); Urgent.check(context); LeaveNews.check(context); Celebration.check(context); } }); }); _urgent = Timer.periodic(const Duration(minutes: 1), (_) { if (mounted) { Urgent.check(context); LeaveNews.check(context); } });
    Api.I.get('/auth/me').then((m) { if (mounted) setState(() { realPerms = List.from(m['permissions'] ?? []); myPerms = List<String>.from(realPerms.map((x) => '$x')); role = '${m['role'] ?? ''}'; myRoles = ['${m['role'] ?? ''}', ...List.from(m['extra_roles'] ?? []).map((x) => '$x')]; myHidden = List<String>.from((m['menu_hidden'] ?? []).map((x) => '$x')); meReady = true; }); }).catchError((_) { if (mounted) setState(() => meReady = true); }); }
  void go(int tab, [String? s]) => setState(() { i = tab; sub = s; });
  @override Widget build(BuildContext c) {
    // channel partners and buyers (mobile-number logins) get their own app, not the employee app
    if (role == 'channel_partner') return const PartnerApp();
    if (role == 'customer') return const CustomerApp();
    if (role == 'loan_agent') return const LoanAgentApp();
    if (!meReady) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final pages = [owner ? OwnerHome(go: go) : HomeScreen(go: go), AttendanceScreen(start: i == 1 ? sub : null), LeaveScreen(start: i == 2 ? sub : null, perms: perms), MoneyScreen(start: i == 3 ? sub : null), MoreScreen(start: i == 4 ? sub : null), if (showAdmin) AdminScreen(perms: perms), if (showCrm) SalesApp(perms: perms, onExit: () => go(0))];
    final onSales = showCrm && i == pages.length - 1;
    final pv = RolePreview.active.value;
    return Scaffold(body: Column(children: [
      if (pv != null) Material(color: Brand.orange, child: SafeArea(bottom: false, child: InkWell(onTap: RolePreview.stop, child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9), child: Row(children: [
        const Icon(Icons.visibility, color: Colors.white, size: 18), const SizedBox(width: 8), Expanded(child: Text('${L.t('Viewing as')}: $pv', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))),
        Text(L.t('Back to my view'), style: const TextStyle(color: Colors.white, decoration: TextDecoration.underline, fontWeight: FontWeight.w700))]))))),
      Expanded(child: Stack(children: [IndexedStack(index: i.clamp(0, pages.length - 1), children: pages), ShreeBubble(goTab: go)]))]),
      bottomNavigationBar: onSales ? null : _BottomBar(index: i.clamp(0, pages.length - 1), onTap: go, items: [
        (Icons.home_outlined, Icons.home_rounded, L.t('Home')),
        (Icons.calendar_month_outlined, Icons.calendar_month, L.t('Attendance')),
        (Icons.flight_takeoff, Icons.flight_takeoff, L.t('Leave')),
        (Icons.account_balance_wallet_outlined, Icons.account_balance_wallet, L.t('Money')),
        (Icons.person_outline, Icons.person, L.t('Me')),
        if (showAdmin) (Icons.admin_panel_settings_outlined, Icons.admin_panel_settings, L.t('Admin')),
        if (showCrm) (Icons.trending_up, Icons.trending_up_rounded, L.t('Sales'))]));
  }
}


/// Bottom menu: every item always shows its name on ONE line (the name shrinks to fit, never wraps or disappears).
class _BottomBar extends StatelessWidget {
  final int index; final void Function(int) onTap; final List<(IconData, IconData, String)> items;
  const _BottomBar({required this.index, required this.onTap, required this.items});
  @override Widget build(BuildContext c) {
    final cs = Theme.of(c).colorScheme; final off = cs.onSurface.withValues(alpha: .62);
    const tabColors = [Color(0xFFF97316), Color(0xFF22C55E), Color(0xFF3B82F6), Color(0xFFA855F7), Color(0xFFEC4899), Color(0xFF14B8A6), Color(0xFFEAB308)];
    return Material(color: Theme.of(c).navigationBarTheme.backgroundColor ?? cs.surfaceContainer, elevation: 6, child: SafeArea(top: false, child: SizedBox(height: 64, child: Row(children: [
      for (var k = 0; k < items.length; k++) Expanded(child: InkWell(key: ValueKey('nav_$k'), onTap: () => onTap(k), child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        AnimatedContainer(duration: const Duration(milliseconds: 200), padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
          decoration: BoxDecoration(gradient: k == index ? LinearGradient(colors: [Color.lerp(tabColors[k % 7], Colors.white, .2)!, tabColors[k % 7]]) : null, borderRadius: BorderRadius.circular(14),
            boxShadow: k == index ? [BoxShadow(color: tabColors[k % 7].withValues(alpha: .35), blurRadius: 10, offset: const Offset(0, 3))] : null),
          child: Icon(k == index ? items[k].$2 : items[k].$1, size: 22, color: k == index ? Colors.white : tabColors[k % 7].withValues(alpha: .85))),
        const SizedBox(height: 3),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 2), child: FittedBox(fit: BoxFit.scaleDown, child: Text(items[k].$3, maxLines: 1, softWrap: false,
          style: TextStyle(fontSize: 11, fontWeight: k == index ? FontWeight.w800 : FontWeight.w600, color: k == index ? tabColors[k % 7] : off))))])))]))));
  }
}
