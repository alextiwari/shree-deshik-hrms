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

class Shell extends StatefulWidget { const Shell({super.key}); @override State<Shell> createState() => ShellState(); }
class ShellState extends State<Shell> with WidgetsBindingObserver {
  int i = 0; String? sub; List perms = []; String role = '';
  bool get showAdmin => perms.contains('*') || ['attendance.read', 'approvals.act', 'materials.read', 'employees.read', 'gps.view', 'visitors.manage', 'meetings.request'].any(perms.contains);
  bool get owner => ['founder', 'director'].contains(role);
  @override void dispose() { WidgetsBinding.instance.removeObserver(this); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState st) { if (st == AppLifecycleState.resumed && mounted) Updater.check(context); }
  @override void initState() { super.initState(); WidgetsBinding.instance.addObserver(this); WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) Future.delayed(const Duration(seconds: 2), () { if (mounted) Updater.check(context); }); }); Api.I.get('/auth/me').then((m) { if (mounted) setState(() { perms = List.from(m['permissions'] ?? []); role = '${m['role'] ?? ''}'; }); }).catchError((_) {}); }
  void go(int tab, [String? s]) => setState(() { i = tab; sub = s; });
  @override Widget build(BuildContext c) {
    final pages = [owner ? OwnerHome(go: go) : HomeScreen(go: go), AttendanceScreen(start: i == 1 ? sub : null), LeaveScreen(start: i == 2 ? sub : null), MoneyScreen(start: i == 3 ? sub : null), MoreScreen(start: i == 4 ? sub : null), if (showAdmin) AdminScreen(perms: perms)];
    return Scaffold(body: IndexedStack(index: i.clamp(0, pages.length - 1), children: pages),
      bottomNavigationBar: NavigationBar(selectedIndex: i.clamp(0, pages.length - 1), onDestinationSelected: (x) => go(x), labelBehavior: NavigationDestinationLabelBehavior.alwaysShow, destinations: [
        const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
        const NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month), label: 'Attendance'),
        const NavigationDestination(icon: Icon(Icons.flight_takeoff), label: 'Leave'),
        const NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: 'Money'),
        const NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Me'),
        if (showAdmin) const NavigationDestination(icon: Icon(Icons.admin_panel_settings_outlined), selectedIcon: Icon(Icons.admin_panel_settings), label: 'Admin')]));
  }
}
