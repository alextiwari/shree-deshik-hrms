import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/api.dart';
import '../core/updater.dart';
import 'home.dart';
import 'attendance.dart';
import 'leave.dart';
import 'money.dart';
import 'more.dart';
import 'admin.dart';
import 'office_web.dart';
import 'login.dart';
import '../core/location.dart';
import '../core/reminders.dart';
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
  /// Full version (the website, same menus and rights) for everyone whose rights open it; Admin and Super Admin start there.
  bool web = false; bool get hasWeb => Office.supported && RolePreview.active.value == null && Office.allowed(realPerms);
  bool get boss => ['super_admin', 'admin'].contains(role);
  Future<void> _webLogout() async {
    await Tracker.I.stop(); await Reminders.cancelPunchOutAlarms(); await Api.I.setToken(null);
    if (mounted) Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
  }
  Future<void> _back() async { if (web && await Office.back()) return; if (!mounted) return; if (!web && i != 0) { go(0); return; } if (web != (boss && hasWeb)) { setState(() { web = boss && hasWeb; i = 0; }); return; } SystemNavigator.pop(); }
  Timer? _urgent; void _lang() { if (mounted) setState(() {}); }
  void _preview() { if (mounted) setState(() { i = 0; web = false; }); }
  @override void dispose() { _urgent?.cancel(); _rights?.cancel(); L.lang.removeListener(_lang); RolePreview.active.removeListener(_preview); WidgetsBinding.instance.removeObserver(this); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState st) { if (st == AppLifecycleState.paused) { AppLock.paused(); HelloShree.background(true); } if (st == AppLifecycleState.resumed) HelloShree.background(false);
    if (st == AppLifecycleState.resumed && mounted) { AppLock.resumed(context); Updater.check(context); Urgent.check(context); Celebration.check(context); LeaveNews.check(context); _refreshRights(); } }
  /// A right the Admin just gave or removed shows up without logging out (on opening the app, and every 5 minutes).
  Timer? _rights;
  Future<void> _refreshRights() async {
    try { final m = await Api.I.get('/auth/me'); if (!mounted || !meReady) return; final p = List<String>.from((m['permissions'] ?? []).map((x) => '$x')); final h = List<String>.from((m['menu_hidden'] ?? []).map((x) => '$x'));
      final old = realPerms.map((x) => '$x').toSet();
      if (old.length != p.length || !old.containsAll(p) || h.join() != myHidden.join()) setState(() { realPerms = p; RolePreview.refresh(List.of(p)); myHidden = h; }); if (old.length != p.length || !old.containsAll(p)) Office.reload(); } catch (_) {}
  }
  @override void initState() { super.initState(); _rights = Timer.periodic(const Duration(minutes: 5), (_) => _refreshRights()); L.lang.addListener(_lang); RolePreview.active.addListener(_preview); WidgetsBinding.instance.addObserver(this); WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) Future.delayed(const Duration(seconds: 2), () { if (mounted) { Updater.check(context); Urgent.check(context); LeaveNews.check(context); Celebration.check(context); } }); }); _urgent = Timer.periodic(const Duration(minutes: 1), (_) { if (mounted) { Urgent.check(context); LeaveNews.check(context); } });
    Api.I.get('/auth/me').then((m) { if (mounted) setState(() { realPerms = List.from(m['permissions'] ?? []); myPerms = List<String>.from(realPerms.map((x) => '$x')); role = '${m['role'] ?? ''}'; myRoles = ['${m['role'] ?? ''}', ...List.from(m['extra_roles'] ?? []).map((x) => '$x')]; myHidden = List<String>.from((m['menu_hidden'] ?? []).map((x) => '$x')); web = boss && hasWeb; meReady = true; }); }).catchError((_) { if (mounted) setState(() => meReady = true); }); }
  void go(int tab, [String? s]) => setState(() { i = tab; sub = s; web = false; });
  @override Widget build(BuildContext c) {
    // channel partners and buyers (mobile-number logins) get their own app, not the employee app
    if (role == 'channel_partner') return const PartnerApp();
    if (role == 'customer') return const CustomerApp();
    if (role == 'loan_agent') return const LoanAgentApp();
    if (!meReady) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    return ValueListenableBuilder<List<String>>(valueListenable: Office.groups, builder: (c, all, _) => _frame(c, hasWeb ? all : const []));
  }

  Widget _frame(BuildContext c, List<String> groups) {
    final full = groups.isNotEmpty; // the website has told its menu groups; until then (or without internet) the app's own screens stay
    final tools = showAdmin || (full && showCrm);
    final pages = [owner ? OwnerHome(go: go) : HomeScreen(go: go), AttendanceScreen(start: i == 1 ? sub : null), LeaveScreen(start: i == 2 ? sub : null, perms: perms), MoneyScreen(start: i == 3 ? sub : null), MoreScreen(start: i == 4 ? sub : null),
      if (tools) AdminScreen(perms: perms, phoneOnly: full, onSales: full && showCrm ? () => go(6) : null), if (showCrm) SalesApp(perms: perms, onExit: () => go(0))];
    final at = i.clamp(0, pages.length - 1); final onSales = !web && showCrm && at == pages.length - 1;
    final pv = RolePreview.active.value;
    final own = <_Nav>[
      _Nav(Icons.home_outlined, Icons.home_rounded, L.t(boss && full ? 'My home' : 'Home'), !web && at == 0, () => go(0)),
      _Nav(Icons.calendar_month_outlined, Icons.calendar_month, L.t('Attendance'), !web && at == 1, () => go(1)),
      _Nav(Icons.flight_takeoff, Icons.flight_takeoff, L.t('Leave'), !web && at == 2, () => go(2)),
      _Nav(Icons.account_balance_wallet_outlined, Icons.account_balance_wallet, L.t('Money'), !web && at == 3, () => go(3)),
      _Nav(Icons.person_outline, Icons.person, L.t('Me'), !web && at == 4, () => go(4))];
    return PopScope(canPop: !hasWeb, onPopInvokedWithResult: (did, _) { if (!did) _back(); }, child: Scaffold(body: Column(children: [
      if (pv != null) Material(color: Brand.orange, child: SafeArea(bottom: false, child: InkWell(onTap: RolePreview.stop, child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9), child: Row(children: [
        const Icon(Icons.visibility, color: Colors.white, size: 18), const SizedBox(width: 8), Expanded(child: Text('${L.t('Viewing as')}: $pv', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))),
        Text(L.t('Back to my view'), style: const TextStyle(color: Colors.white, decoration: TextDecoration.underline, fontWeight: FontWeight.w700))]))))),
      Expanded(child: Stack(children: [IndexedStack(index: web && hasWeb ? 0 : at + 1, children: [hasWeb ? OfficeWeb(key: const ValueKey('office'), onLogout: _webLogout) : const SizedBox.shrink(), ...pages]), ShreeBubble(goTab: go)]))]),
      bottomNavigationBar: onSales ? null : ListenableBuilder(listenable: Listenable.merge([Office.active, Office.badge]), builder: (c, _) {
        final office = [for (final g in groups) _Nav(_groupIcon(g).$1, _groupIcon(g).$2, L.t(g), web && Office.active.value == g, () { if (!web) setState(() => web = true); Office.open(g); }, badge: g == 'Overview' ? Office.badge.value : 0)];
        return _BottomBar(items: [
          if (boss) ...office, ...own, if (!boss) ...office,
          if (tools) _Nav(full ? Icons.widgets_outlined : Icons.admin_panel_settings_outlined, full ? Icons.widgets : Icons.admin_panel_settings, L.t(full ? 'Phone tools' : 'Admin'), !web && at == 5, () => go(5)),
          if (showCrm && !full) _Nav(Icons.trending_up, Icons.trending_up_rounded, L.t('Sales'), onSales, () => go(pages.length - 1))]); })));
  }
}

/// Icon of a website menu group (same meaning as on the website).
(IconData, IconData) _groupIcon(String g) => switch (g) {
  'Overview' => (Icons.dashboard_outlined, Icons.dashboard), 'Projects' => (Icons.apartment_outlined, Icons.apartment), 'Pre-sales' => (Icons.person_search_outlined, Icons.person_search),
  'Sales' => (Icons.verified_outlined, Icons.verified), 'Post-sales' => (Icons.payments_outlined, Icons.payments), 'Home loans' => (Icons.account_balance_outlined, Icons.account_balance),
  'Construction' => (Icons.engineering_outlined, Icons.engineering), 'HR' => (Icons.groups_outlined, Icons.groups), 'Accounts' => (Icons.calculate_outlined, Icons.calculate),
  'Administration' => (Icons.admin_panel_settings_outlined, Icons.admin_panel_settings), _ => (Icons.circle_outlined, Icons.circle) };

class _Nav { final IconData off, on; final String label; final bool sel; final VoidCallback tap; final int badge; const _Nav(this.off, this.on, this.label, this.sel, this.tap, {this.badge = 0}); }

/// Bottom menu, one for the whole app: slide it left / right when there are more items than fit. The chosen item always comes into view.
class _BottomBar extends StatefulWidget { final List<_Nav> items; const _BottomBar({required this.items}); @override State<_BottomBar> createState() => _BarState(); }
class _BarState extends State<_BottomBar> {
  final sc = ScrollController(); double w = 0, view = 0; int last = -1;
  @override void dispose() { sc.dispose(); super.dispose(); }
  void _show() { final k = widget.items.indexWhere((x) => x.sel); if (k < 0 || k == last || !sc.hasClients) return; last = k;
    sc.animateTo((k * w - (view - w) / 2).clamp(0.0, sc.position.maxScrollExtent), duration: const Duration(milliseconds: 260), curve: Curves.easeOut); }
  @override Widget build(BuildContext c) {
    final cs = Theme.of(c).colorScheme; WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) _show(); });
    return Material(color: Theme.of(c).navigationBarTheme.backgroundColor ?? cs.surface, elevation: 6, child: SafeArea(top: false, child: SizedBox(height: 66, child: LayoutBuilder(builder: (c, box) {
      view = box.maxWidth; final n = widget.items.length; w = n <= 5 ? view / n : (view / n < 80 ? 80.0 : view / n);
      return ListView.builder(controller: sc, scrollDirection: Axis.horizontal, itemExtent: w, itemCount: n, itemBuilder: (c, k) { final x = widget.items[k]; final col = x.sel ? Brand.orange : cs.onSurfaceVariant;
        return Semantics(selected: x.sel, button: true, child: InkWell(key: ValueKey('nav_$k'), onTap: x.tap, child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Stack(clipBehavior: Clip.none, children: [
            AnimatedContainer(duration: const Duration(milliseconds: 180), width: 48, height: 30, decoration: BoxDecoration(color: x.sel ? Brand.orange : Colors.transparent, borderRadius: BorderRadius.circular(15)), child: Icon(x.sel ? x.on : x.off, size: 22, color: x.sel ? Colors.white : col)),
            if (x.badge > 0) Positioned(right: -2, top: -4, child: Container(padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1), decoration: BoxDecoration(color: Brand.err, borderRadius: BorderRadius.circular(9)), child: Text('${x.badge}', style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w700))))]),
          const SizedBox(height: 3),
          Padding(padding: const EdgeInsets.symmetric(horizontal: 3), child: FittedBox(fit: BoxFit.scaleDown, child: Text(x.label, maxLines: 1, softWrap: false, style: TextStyle(fontSize: 11.5, fontWeight: x.sel ? FontWeight.w800 : FontWeight.w600, color: col))))]))); });
    }))));
  }
}
