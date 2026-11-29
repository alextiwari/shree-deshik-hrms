import 'dart:io';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:image_picker/image_picker.dart';
import '../core/theme.dart';

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹ ', decimalDigits: 0);
String inr(dynamic v) => v == null ? '—' : _inr.format(num.tryParse(v.toString()) ?? 0);
String dmy(dynamic d) => d == null ? '—' : DateFormat('d MMM yyyy').format(DateTime.parse(d.toString()));
String hhmm(dynamic d) => d == null ? '—' : DateFormat('hh:mm a').format(DateTime.parse(d.toString()).toLocal());
String ymd(DateTime d) => DateFormat('yyyy-MM-dd').format(d);
String hm(int minutes) => minutes <= 0 ? '0m' : '${minutes ~/ 60}h ${(minutes % 60).toString().padLeft(2, '0')}m';
void toast(BuildContext c, String m, {bool error = false}) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(m), backgroundColor: error ? Colors.red.shade700 : null));

Color statusColor(String s) => switch (s) {
      'approved' || 'paid' || 'present' || 'active' || 'acknowledged' || 'completed' || 'inside site' || 'on time' => Brand.ok,
      'pending' || 'submitted' || 'under_review' || 'half_day' || 'short_hours' || 'info_requested' || 'late' => Brand.warn,
      'rejected' || 'absent' || 'missed_punch' || 'outside site' => Brand.err,
      'on_leave' || 'payment_processing' || 'in_progress' || 'working' => Brand.blue,
      _ => Colors.blueGrey };
Widget chip(String s, {IconData? icon}) { final c = statusColor(s); return Container(padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4), decoration: BoxDecoration(color: c.withValues(alpha: .13), borderRadius: BorderRadius.circular(20)),
    child: Row(mainAxisSize: MainAxisSize.min, children: [if (icon != null) ...[Icon(icon, size: 13, color: c), const SizedBox(width: 4)], Text(s.replaceAll('_', ' '), style: TextStyle(color: c, fontSize: 11.5, fontWeight: FontWeight.w700))])); }

/// Content never gets wider than [max] (tablets / foldables), centred.
class Constrained extends StatelessWidget { final Widget child; final double max; const Constrained({super.key, required this.child, this.max = 760}); @override Widget build(BuildContext c) => Align(alignment: Alignment.topCenter, child: ConstrainedBox(constraints: BoxConstraints(maxWidth: max), child: child)); }

/// Big page title used by the inner tabs.
class PageTitle extends StatelessWidget {
  final String title; final String? sub; final Widget? action; const PageTitle(this.title, {super.key, this.sub, this.action});
  @override Widget build(BuildContext c) { final t = Theme.of(c); return Container(color: t.colorScheme.surface, padding: EdgeInsets.fromLTRB(18, MediaQuery.of(c).padding.top + 10, 12, 14),
    child: Constrained(child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800, letterSpacing: -.3)), if (sub != null) Text(sub!, style: TextStyle(fontSize: 12.5, color: t.colorScheme.onSurfaceVariant))])), if (action != null) action!]))); }
}

class Section extends StatelessWidget {
  final String title; final String? action; final VoidCallback? onAction; const Section(this.title, {super.key, this.action, this.onAction});
  @override Widget build(BuildContext c) => Padding(padding: const EdgeInsets.fromLTRB(4, 6, 4, 8), child: Row(children: [Expanded(child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))), if (action != null) InkWell(onTap: onAction, child: Text(action!, style: const TextStyle(color: Brand.orange, fontWeight: FontWeight.w700, fontSize: 12.5)))]));
}

/// Rounded tinted icon box.
class IconBox extends StatelessWidget {
  final IconData icon; final Color color; final double size; const IconBox(this.icon, this.color, {super.key, this.size = 44});
  @override Widget build(BuildContext c) => Container(width: size, height: size, decoration: BoxDecoration(color: color.withValues(alpha: Theme.of(c).brightness == Brightness.dark ? .2 : .12), borderRadius: BorderRadius.circular(size * .32)), child: Icon(icon, color: color, size: size * .48));
}

/// Profile photo (file or network) or initials.
class Avatar extends StatelessWidget {
  final String name; final File? file; final String? url; final double size; final Color ring;
  const Avatar({super.key, required this.name, this.file, this.url, this.size = 48, this.ring = Colors.white});
  @override Widget build(BuildContext c) {
    final ini = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).map((w) => w[0]).take(2).join().toUpperCase();
    final fallback = Container(alignment: Alignment.center, decoration: const BoxDecoration(gradient: LinearGradient(colors: [Brand.orange, Brand.orange2])), child: Text(ini.isEmpty ? '?' : ini, style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: size * .36)));
    Widget img = fallback;
    if (file != null) { img = Image.file(file!, fit: BoxFit.cover, errorBuilder: (_, __, ___) => fallback); } else if (url != null) { img = Image.network(url!, fit: BoxFit.cover, errorBuilder: (_, __, ___) => fallback); }
    return Container(width: size, height: size, padding: EdgeInsets.all(size > 60 ? 3 : 2), decoration: BoxDecoration(shape: BoxShape.circle, color: ring.withValues(alpha: .6)), child: ClipOval(child: img));
  }
}

/// Password field with 👁 show / hide.
class PasswordField extends StatefulWidget {
  final TextEditingController controller; final String label; final IconData icon; final TextInputAction? action; final VoidCallback? onSubmit;
  const PasswordField({super.key, required this.controller, this.label = 'Password', this.icon = Icons.lock_outline, this.action, this.onSubmit});
  @override State<PasswordField> createState() => _PwState();
}
class _PwState extends State<PasswordField> {
  bool show = false;
  @override Widget build(BuildContext c) => TextField(controller: widget.controller, obscureText: !show, textInputAction: widget.action, onSubmitted: (_) => widget.onSubmit?.call(), autocorrect: false, enableSuggestions: false,
    decoration: InputDecoration(labelText: widget.label, prefixIcon: Icon(widget.icon), suffixIcon: IconButton(tooltip: show ? 'Hide password' : 'Show password', icon: Icon(show ? Icons.visibility_off_outlined : Icons.visibility_outlined), onPressed: () => setState(() => show = !show))));
}

class Loader<T> extends StatefulWidget {
  final Future<T> Function() load; final Widget Function(BuildContext, T, VoidCallback reload) builder;
  const Loader({super.key, required this.load, required this.builder});
  @override State<Loader<T>> createState() => _LoaderState<T>();
}
class _LoaderState<T> extends State<Loader<T>> {
  late Future<T> f; @override void initState() { super.initState(); f = widget.load(); }
  void reload() => setState(() => f = widget.load());
  @override Widget build(BuildContext c) => FutureBuilder<T>(future: f, builder: (c, s) {
    if (s.hasError) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.cloud_off, size: 40, color: Colors.grey), const SizedBox(height: 8), Text(s.error.toString(), textAlign: TextAlign.center), TextButton(onPressed: reload, child: const Text('Retry'))])));
    if (!s.hasData) return const Center(child: CircularProgressIndicator());
    return RefreshIndicator(onRefresh: () async => reload(), child: widget.builder(c, s.data as T, reload));
  });
}

/// Quick-action grid that adapts its columns to the screen width (4 on phones, 6 on tablets / folds).
class AdaptiveGrid extends StatelessWidget {
  final List<Widget> children; final double minTile; const AdaptiveGrid({super.key, required this.children, this.minTile = 82});
  @override Widget build(BuildContext c) => LayoutBuilder(builder: (c, box) { final cols = (box.maxWidth / minTile).floor().clamp(3, 6);
    return GridView(gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: cols, mainAxisSpacing: 12, crossAxisSpacing: 4, mainAxisExtent: 92), shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), children: children); });
}

/// (42) Profile photo from camera or gallery (gallery can be switched off by the admin).
Future<XFile?> pickProfilePhoto(BuildContext context, {bool allowGallery = true}) async {
  final src = !allowGallery ? ImageSource.camera : await showModalBottomSheet<ImageSource>(context: context, builder: (c) => SafeArea(child: Column(mainAxisSize: MainAxisSize.min, children: [
    ListTile(leading: const Icon(Icons.photo_camera_front), title: const Text('Take photo with camera'), onTap: () => Navigator.pop(c, ImageSource.camera)),
    ListTile(leading: const Icon(Icons.photo_library_outlined), title: const Text('Choose from gallery'), onTap: () => Navigator.pop(c, ImageSource.gallery)), const SizedBox(height: 8)])));
  if (src == null) return null;
  return ImagePicker().pickImage(source: src, preferredCameraDevice: CameraDevice.front, imageQuality: 80, maxWidth: 1000, maxHeight: 1000);
}
