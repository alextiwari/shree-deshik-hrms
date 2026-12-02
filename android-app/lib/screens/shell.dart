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

class Shell extends StatefulWidget { const Shell({super.key}); @override State<Shell> createState() => ShellState(); }
class ShellState extends State<Shell> with WidgetsBindingObserver {
  int i = 0; String? sub; List perms = []; String role = ''; bool meReady = false;
  bool get showAdmin => perms.contains('*') || ['attendance.read', 'approvals.act', 'materials.read', 'employees.read', 'gps.view', 'visitors.manage', 'meetings.request'].any(perms.contains);
  bool get owner => ['founder', 'director'].contains(role);
  /// Sales CRM tab: anyone whose roles (main + extra) give sales / telecalling rights.
  bool get showCrm => perms.contains('*') || ['crm.leads.own', 'crm.leads.all', 'crm.telecall'].any(perms.contains);
  Timer? _urgent; void _lang() { if (mounted) setState(() {}); }
  @override void dispose() { _urgent?.cancel(); L.lang.removeListener(_lang); WidgetsBinding.instance.removeObserver(this); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState st) { if (st == AppLifecycleState.paused) { AppLock.paused(); HelloShree.background(true); } if (st == AppLifecycleState.resumed) HelloShree.background(false);
    if (st == AppLifecycleState.resumed && mounted) { AppLock.resumed(context); Updater.check(context); Urgent.check(context); Celebration.check(context); LeaveNews.check(context); } }
  @override void initState() { super.initState(); L.lang.addListener(_lang); WidgetsBinding.instance.addObserver(this); WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) Future.delayed(const Duration(seconds: 2), () { if (mounted) { Updater.check(context); Urgent.check(context); LeaveNews.check(context); } }); }); _urgent = Timer.periodic(const Duration(minutes: 1), (_) { if (mounted) { Urgent.check(context); LeaveNews.check(context); } });
    Api.I.get('/auth/me').then((m) { if (mounted) setState(() { perms = List.from(m['permissions'] ?? []); myPerms = List<String>.from(perms.map((x) => '$x')); role = '${m['role'] ?? ''}'; meReady = true; }); }).catchError((_) { if (mounted) setState(() => meReady = true); }); }
  void go(int tab, [String? s]) => setState(() { i = tab; sub = s; });
  @override Widget build(BuildContext c) {
    // channel partners and buyers (mobile-number logins) get their own app, not the employee app
    if (role == 'channel_partner') return const PartnerApp();
    if (role == 'customer') return const CustomerApp();
    if (!meReady) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final pages = [owner ? OwnerHome(go: go) : HomeScreen(go: go), AttendanceScreen(start: i == 1 ? sub : null), LeaveScreen(start: i == 2 ? sub : null, perms: perms), MoneyScreen(start: i == 3 ? sub : null), MoreScreen(start: i == 4 ? sub : null), if (showAdmin) AdminScreen(perms: perms), if (showCrm) CrmScreen(perms: perms)];
    return Scaffold(body: Stack(children: [IndexedStack(index: i.clamp(0, pages.length - 1), children: pages), ShreeBubble(goTab: go)]),
      bottomNavigationBar: NavigationBar(selectedIndex: i.clamp(0, pages.length - 1), onDestinationSelected: (x) => go(x), labelBehavior: pages.length > 5 ? NavigationDestinationLabelBehavior.onlyShowSelected : NavigationDestinationLabelBehavior.alwaysShow, destinations: [
        NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: L.t('Home')),
        NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month), label: L.t('Attendance')),
        NavigationDestination(icon: Icon(Icons.flight_takeoff), label: L.t('Leave')),
        NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: L.t('Money')),
        NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: L.t('Me')),
        if (showAdmin) NavigationDestination(icon: Icon(Icons.admin_panel_settings_outlined), selectedIcon: Icon(Icons.admin_panel_settings), label: L.t('Admin')),
        if (showCrm) NavigationDestination(icon: Icon(Icons.trending_up), selectedIcon: Icon(Icons.trending_up_rounded), label: L.t('Sales'))]));
  }
}
