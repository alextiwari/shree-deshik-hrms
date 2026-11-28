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
    final pages = [HomeScreen(go: go), const AttendanceScreen(), LeaveScreen(start: sub), MoneyScreen(start: sub), MoreScreen(start: sub)];
    return Scaffold(body: SafeArea(top: i != 0, child: IndexedStack(index: i, children: pages)),
      bottomNavigationBar: NavigationBar(selectedIndex: i, onDestinationSelected: (x) => go(x), destinations: const [
        NavigationDestination(icon: Icon(Icons.home_outlined), label: 'Home'), NavigationDestination(icon: Icon(Icons.calendar_month_outlined), label: 'Attendance'),
        NavigationDestination(icon: Icon(Icons.flight_takeoff), label: 'Leave'), NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), label: 'Money'),
        NavigationDestination(icon: Icon(Icons.person_outline), label: 'Me')]));
  }
}
