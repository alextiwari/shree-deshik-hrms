import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
String inr(dynamic v) => v == null ? '—' : _inr.format(num.tryParse(v.toString()) ?? 0);
String dmy(dynamic d) => d == null ? '—' : DateFormat('d MMM yyyy').format(DateTime.parse(d.toString()));
String hhmm(dynamic d) => d == null ? '—' : DateFormat('hh:mm a').format(DateTime.parse(d.toString()).toLocal());
String ymd(DateTime d) => DateFormat('yyyy-MM-dd').format(d);
void toast(BuildContext c, String m, {bool error = false}) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(m), backgroundColor: error ? Colors.red.shade700 : null));

Color statusColor(String s) => switch (s) {
      'approved' || 'paid' || 'present' || 'active' || 'acknowledged' || 'completed' => Colors.green.shade700,
      'pending' || 'submitted' || 'under_review' || 'half_day' || 'short_hours' || 'info_requested' => Colors.orange.shade800,
      'rejected' || 'absent' || 'missed_punch' => Colors.red.shade700,
      'on_leave' || 'payment_processing' || 'in_progress' => Colors.blue.shade700,
      _ => Colors.blueGrey };
Widget chip(String s) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: statusColor(s).withOpacity(.12), borderRadius: BorderRadius.circular(20)),
    child: Text(s.replaceAll('_', ' '), style: TextStyle(color: statusColor(s), fontSize: 11.5, fontWeight: FontWeight.w600)));

class Loader<T> extends StatefulWidget {
  final Future<T> Function() load; final Widget Function(BuildContext, T, VoidCallback reload) builder;
  const Loader({super.key, required this.load, required this.builder});
  @override State<Loader<T>> createState() => _LoaderState<T>();
}
class _LoaderState<T> extends State<Loader<T>> {
  late Future<T> f; @override void initState() { super.initState(); f = widget.load(); }
  void reload() => setState(() => f = widget.load());
  @override Widget build(BuildContext c) => FutureBuilder<T>(future: f, builder: (c, s) {
    if (s.hasError) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [Text(s.error.toString(), textAlign: TextAlign.center), TextButton(onPressed: reload, child: const Text('Retry'))])));
    if (!s.hasData) return const Center(child: CircularProgressIndicator());
    return RefreshIndicator(onRefresh: () async => reload(), child: widget.builder(c, s.data as T, reload));
  });
}
