import 'package:flutter/material.dart';

import '../core/api.dart';
import '../core/branding.dart';

void toast(BuildContext context, String msg, {bool bad = false}) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg), backgroundColor: bad ? Branding.I.danger : null, behavior: SnackBarBehavior.floating));
}

/// runs an action, shows the result, returns true on success
Future<bool> run(BuildContext context, Future<dynamic> Function() fn, String ok) async {
  try {
    await fn();
    if (context.mounted) toast(context, ok);
    return true;
  } on ApiException catch (e) {
    if (context.mounted) toast(context, e.message, bad: true);
  } catch (e) {
    if (context.mounted) toast(context, e.toString(), bad: true);
  }
  return false;
}

/// loads data once and offers pull-to-refresh
class Loader<T> extends StatefulWidget {
  const Loader({super.key, required this.load, required this.builder, this.empty});
  final Future<T> Function() load;
  final Widget Function(BuildContext context, T data, Future<void> Function() reload) builder;
  final String? empty;
  @override
  State<Loader<T>> createState() => _LoaderState<T>();
}

class _LoaderState<T> extends State<Loader<T>> {
  T? data;
  String? error;
  bool busy = true;
  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    setState(() => busy = data == null);
    try {
      final d = await widget.load();
      if (mounted) setState(() { data = d; error = null; busy = false; });
    } catch (e) {
      if (mounted) setState(() { error = e.toString(); busy = false; });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (busy) return const Center(child: CircularProgressIndicator());
    if (data == null) {
      return RefreshIndicator(
        onRefresh: reload,
        child: ListView(children: [const SizedBox(height: 120), Center(child: Text(error ?? 'Could not load', textAlign: TextAlign.center)), Center(child: TextButton(onPressed: reload, child: const Text('Try again')))]),
      );
    }
    return RefreshIndicator(onRefresh: reload, child: widget.builder(context, data as T, reload));
  }
}

class StatusChip extends StatelessWidget {
  const StatusChip(this.text, {super.key, this.color});
  final String text;
  final Color? color;
  static Color colorFor(String s) {
    final b = Branding.I;
    if (['approved', 'paid', 'completed', 'present', 'active', 'acknowledged', 'cleared', 'live'].contains(s)) return b.success;
    if (['rejected', 'absent', 'cancelled', 'reopened', 'lost'].contains(s)) return b.danger;
    if (['pending', 'in_review', 'submitted', 'under_review', 'info_requested', 'late', 'half_day', 'payment_processing'].contains(s)) return b.warning;
    return b.muted;
  }

  @override
  Widget build(BuildContext context) {
    final c = color ?? colorFor(text);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(99)),
      child: Text(text.replaceAll('_', ' '), style: TextStyle(color: c, fontWeight: FontWeight.w700, fontSize: 12)),
    );
  }
}

class Section extends StatelessWidget {
  const Section(this.title, {super.key, this.trailing});
  final String title;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 12, 6),
        child: Row(children: [Expanded(child: Text(title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700))), if (trailing != null) trailing!]),
      );
}

class Empty extends StatelessWidget {
  const Empty(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.all(32), child: Center(child: Text(text, style: TextStyle(color: Branding.I.muted), textAlign: TextAlign.center)));
}

/// simple bottom-sheet form helper
Future<T?> sheet<T>(BuildContext context, Widget child) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (c) => Padding(padding: EdgeInsets.only(bottom: MediaQuery.of(c).viewInsets.bottom), child: SingleChildScrollView(padding: const EdgeInsets.all(16), child: child)),
    );

Widget logo({double h = 40}) {
  final url = Branding.I.logoUrl;
  final fallback = Image.asset('assets/brand/mark.png', height: h);
  return url == null ? fallback : Image.network(url, height: h, errorBuilder: (_, __, ___) => fallback);
}
