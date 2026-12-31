import 'dart:io';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:image_picker/image_picker.dart';
import 'package:speech_to_text/speech_to_text.dart';
import 'package:google_mlkit_translation/google_mlkit_translation.dart';
import '../core/theme.dart';
import '../core/lang.dart';

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹ ', decimalDigits: 0);
String inr(dynamic v) => v == null ? '—' : _inr.format(num.tryParse(v.toString()) ?? 0);
String dmy(dynamic d) => d == null ? '—' : DateFormat('d MMM yyyy').format(DateTime.parse(d.toString()));
/// The logged-in person's rights (main role + extra roles), filled by the Shell after /auth/me.
List<String> myPerms = [];
List<String> myRoles = [];
/// Website menu links the Admin hid for this person (Customize menu) – the app hides the same sections.
List<String> myHidden = [];
/// Site work only for people whose (main or extra) role is a site role, e.g. Site Manager / Site Supervisor / Site Engineer.
bool get isSiteRole => myRoles.any((r) => r.toLowerCase().contains('site'));
/// Admin / Super Admin by role (main or extra), not by a right; hidden while previewing another role.
bool get isAdminRole => (RolePreview.active.value == null ? myRoles : [RolePreview.active.value!]).any((r) => const ['admin', 'super_admin', 'super admin'].contains(r.toLowerCase()));
bool canDo(List<String> any) => myPerms.contains('*') || any.any(myPerms.contains);
/// Admin's "View as a role": the app shows the menus of another role (only menus – the server still answers with the admin's own rights).
class RolePreview {
  static final active = ValueNotifier<String?>(null);
  static List<String> perms = [], _real = [];
  static void start(String role, List<String> p) { if (active.value == null) _real = List.of(myPerms); perms = p; myPerms = List.of(p); active.value = role; }
  /// Fresh rights from the server; while previewing a role only the stored own rights change.
  static void refresh(List<String> p) { if (active.value == null) { myPerms = p; } else { _real = p; } }
  static void stop() { if (active.value == null) return; myPerms = List.of(_real); active.value = null; }
}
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
  /// Colourful icon tile (like the demo): bright gradient with a white icon.
  @override Widget build(BuildContext c) => Container(width: size, height: size, decoration: BoxDecoration(borderRadius: BorderRadius.circular(size * .32),
    gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color.lerp(color, Colors.white, .22)!, color]),
    boxShadow: [BoxShadow(color: color.withValues(alpha: .35), blurRadius: 10, offset: const Offset(0, 4))]), child: Icon(icon, color: Colors.white, size: size * .5));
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
    if (s.hasError) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.cloud_off, size: 40, color: Colors.grey), const SizedBox(height: 8), Text(s.error.toString(), textAlign: TextAlign.center), TextButton(onPressed: reload, child: Text(L.t('Retry')))])));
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
    ListTile(leading: const Icon(Icons.photo_camera_front), title: Text(L.t('Take photo with camera')), onTap: () => Navigator.pop(c, ImageSource.camera)),
    ListTile(leading: const Icon(Icons.photo_library_outlined), title: Text(L.t('Choose from gallery')), onTap: () => Navigator.pop(c, ImageSource.gallery)), const SizedBox(height: 8)])));
  if (src == null) return null;
  return ImagePicker().pickImage(source: src, preferredCameraDevice: CameraDevice.front, imageQuality: 80, maxWidth: 1000, maxHeight: 1000);
}

// ---------------- Voice typing: speak in Hindi / English / Gujarati and the words are typed into the field
final _stt = SpeechToText(); bool _sttReady = false; String _sttLang = 'hi_IN';
/// (89) Hindi speech → English text, translated on the phone (Google ML Kit; first use downloads ~30 MB, then works offline).
Future<String> hindiToEnglish(String s) async {
  final mm = OnDeviceTranslatorModelManager();
  for (final l in [TranslateLanguage.english, TranslateLanguage.hindi]) { if (!await mm.isModelDownloaded(l.bcpCode)) await mm.downloadModel(l.bcpCode, isWifiRequired: false); }
  final tr = OnDeviceTranslator(sourceLanguage: TranslateLanguage.hindi, targetLanguage: TranslateLanguage.english);
  try { return await tr.translateText(s); } finally { tr.close(); }
}
Future<void> voiceType(BuildContext context, TextEditingController c) async {
  final text = await showModalBottomSheet<String>(context: context, isScrollControlled: true, builder: (_) => const _VoiceSheet());
  if (text == null || text.trim().isEmpty) return;
  final t = c.text.trim(); c.text = t.isEmpty ? text.trim() : '$t ${text.trim()}'; c.selection = TextSelection.collapsed(offset: c.text.length);
}
class MicButton extends StatelessWidget {
  final TextEditingController controller; const MicButton({super.key, required this.controller});
  @override Widget build(BuildContext context) => IconButton(icon: const Icon(Icons.mic_none_rounded, color: Brand.orange), tooltip: L.t('बोलकर लिखें'), onPressed: () => voiceType(context, controller));
}
class _VoiceSheet extends StatefulWidget { const _VoiceSheet(); @override State<_VoiceSheet> createState() => _VoiceState(); }
class _VoiceState extends State<_VoiceSheet> {
  String words = '', error = '', english = ''; bool listening = false, translating = false;
  static const langs = {'hi_IN': 'हिंदी', 'hi_en': 'हिंदी → English', 'en_IN': 'English', 'gu_IN': 'ગુજરાતી'};
  Future<void> _translate() async {
    if (words.trim().isEmpty) return; setState(() { translating = true; error = ''; });
    try { final e = await hindiToEnglish(words); if (mounted) setState(() => english = e); }
    catch (e) { if (mounted) setState(() => error = 'Translate नहीं हो पाया (पहली बार internet चाहिए): $e'); }
    finally { if (mounted) setState(() => translating = false); }
  }
  @override void initState() { super.initState(); _start(); }
  @override void dispose() { _stt.cancel(); super.dispose(); }
  Future<void> _start() async {
    setState(() { error = ''; });
    try {
      if (!_sttReady) _sttReady = await _stt.initialize(onStatus: (s) { if (mounted && (s == 'done' || s == 'notListening')) { setState(() => listening = false); if (_sttLang == 'hi_en' && english.isEmpty) _translate(); } },
        onError: (e) { if (mounted) setState(() { listening = false; if (e.errorMsg != 'error_no_match' && e.errorMsg != 'error_speech_timeout') error = L.t('आवाज़ समझ नहीं आई – फिर से बोलिए'); }); });
      if (!_sttReady) { setState(() => error = L.t('Voice typing चालू नहीं हो पाया। Microphone की permission दें, और phone में Google app होना चाहिए।')); return; }
      await _stt.listen(onResult: (r) { if (mounted) setState(() => words = r.recognizedWords); }, localeId: _sttLang == 'hi_en' ? 'hi_IN' : _sttLang, listenFor: const Duration(seconds: 60), pauseFor: const Duration(seconds: 5),
        listenOptions: SpeechListenOptions(partialResults: true, listenMode: ListenMode.dictation, cancelOnError: true));
      if (mounted) setState(() => listening = true);
    } catch (e) { if (mounted) setState(() => error = 'Voice typing चालू नहीं हो पाया: $e'); }
  }
  Future<void> _restart() async { await _stt.stop(); setState(() { words = ''; english = ''; listening = false; }); await _start(); }
  @override Widget build(BuildContext c) {
    final t = Theme.of(c);
    return Padding(padding: EdgeInsets.fromLTRB(20, 18, 20, MediaQuery.of(c).viewInsets.bottom + 24), child: Column(mainAxisSize: MainAxisSize.min, children: [
      Text(listening ? L.t('बोलिए… सुन रहा हूँ') : L.t('बोलकर लिखें'), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      Wrap(spacing: 8, children: [for (final e in langs.entries) ChoiceChip(label: Text(e.value), selected: _sttLang == e.key, onSelected: (_) { _sttLang = e.key; _restart(); })]),
      const SizedBox(height: 16),
      GestureDetector(onTap: listening ? () => _stt.stop() : _restart, child: AnimatedContainer(duration: const Duration(milliseconds: 300), width: listening ? 92 : 80, height: listening ? 92 : 80,
        decoration: BoxDecoration(shape: BoxShape.circle, color: listening ? Brand.orange : t.colorScheme.surfaceContainerHighest, boxShadow: listening ? [BoxShadow(color: Brand.orange.withValues(alpha: .4), blurRadius: 24, spreadRadius: 4)] : null),
        child: Icon(listening ? Icons.mic : Icons.mic_none, size: 40, color: listening ? Colors.white : Brand.orange))),
      const SizedBox(height: 6), Text(listening ? L.t('रुकने के लिए mic दबाएँ') : L.t('फिर बोलने के लिए mic दबाएँ'), style: TextStyle(fontSize: 12, color: t.colorScheme.onSurfaceVariant)),
      const SizedBox(height: 14),
      Container(width: double.infinity, constraints: const BoxConstraints(minHeight: 70), padding: const EdgeInsets.all(12), decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: t.dividerColor)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(words.isEmpty ? (error.isEmpty ? '…' : error) : words, style: TextStyle(fontSize: 16, color: words.isEmpty && error.isNotEmpty ? Brand.err : null)),
          if (_sttLang == 'hi_en' && (english.isNotEmpty || translating)) ...[const Divider(), Text(translating ? L.t('English में बदल रहा हूँ…') : english, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Brand.blue))],
          if (words.isNotEmpty && error.isNotEmpty) Text(error, style: const TextStyle(color: Brand.err, fontSize: 12))])),
      const SizedBox(height: 14),
      Row(children: [Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(c), child: Text(L.t('Cancel')))), const SizedBox(width: 10),
        Expanded(child: FilledButton.icon(onPressed: words.isEmpty || translating ? null : () async { await _stt.stop(); if (_sttLang == 'hi_en') { if (english.isEmpty) await _translate(); if (!c.mounted) return; Navigator.pop(c, english.isEmpty ? words : english); } else { if (c.mounted) Navigator.pop(c, words); } }, icon: const Icon(Icons.check), label: Text(L.t('लिख दो'))))]),
    ]));
  }
}

/// Asks for a reason (late punch-in, early punch-out, overtime): quick choices, typing or voice.
/// Returns the reason, '' when [required] is false and the user skipped, or null when cancelled.
Future<String?> askReason(BuildContext context, {required String title, required String hint, IconData icon = Icons.edit_note, List<String> chips = const [], String? note, bool required = true}) {
  final c = TextEditingController();
  return showModalBottomSheet<String>(context: context, isScrollControlled: true, isDismissible: true, builder: (s) => StatefulBuilder(builder: (s, set) => Padding(
    padding: EdgeInsets.fromLTRB(20, 4, 20, MediaQuery.of(s).viewInsets.bottom + 22), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Center(child: IconBox(icon, Brand.orange, size: 58)), const SizedBox(height: 10),
      Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
      if (note != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(note, textAlign: TextAlign.center, style: TextStyle(color: Theme.of(s).colorScheme.onSurfaceVariant))),
      const SizedBox(height: 12),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final ch in chips) ActionChip(label: Text(ch), onPressed: () => set(() => c.text = ch))]),
      const SizedBox(height: 10),
      TextField(controller: c, autofocus: chips.isEmpty, maxLines: 2, onChanged: (_) => set(() {}), decoration: InputDecoration(labelText: L.t('कारण / Reason'), hintText: hint, suffixIcon: MicButton(controller: c))),
      const SizedBox(height: 14),
      Row(children: [
        Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(s, required ? null : ''), child: Text(required ? L.t('Cancel') : L.t('Skip')))), const SizedBox(width: 10),
        Expanded(flex: 2, child: FilledButton(onPressed: c.text.trim().isEmpty ? null : () => Navigator.pop(s, c.text.trim()), child: Text(L.t('Save & continue')))),
      ]),
    ]))));
}
