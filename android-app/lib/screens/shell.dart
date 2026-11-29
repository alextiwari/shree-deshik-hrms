import 'package:flutter/material.dart';
import 'home.dart';
import 'attendance.dart';
import 'leave.dart';
import 'money.dart';
import 'more.dart';

class Shell extends StatefulWidget { const Shell({super.key}); @override State<Shell> createState() => ShellState(); }
class ShellState extends State<Shell> {
  int i = 0; String? sub;
  void go(int tab, [String? s]) => setState(() { i = tab; sub = s; });
  @override Widget build(BuildContext c) {
    final pages = [HomeScreen(go: go), AttendanceScreen(start: i == 1 ? sub : null), LeaveScreen(start: i == 2 ? sub : null), MoneyScreen(start: i == 3 ? sub : null), MoreScreen(start: i == 4 ? sub : null)];
    return Scaffold(body: IndexedStack(index: i, children: pages),
      bottomNavigationBar: NavigationBar(selectedIndex: i, onDestinationSelected: (x) => go(x), destinations: const [
        NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
        NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month), label: 'Attendance'),
        NavigationDestination(icon: Icon(Icons.flight_takeoff), label: 'Leave'),
        NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet), label: 'Money'),
        NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Me')]));
  }
}
