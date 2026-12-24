import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';

/// Vastu Compass: a live 32-pada chakra that turns with the phone, the right direction for 20 rooms / things,
/// what to do when something is in a wrong direction, and a saved report of the house.
/// Rules come from assets/vastu.json (popular Vastu tradition). Heading comes from the phone's sensor
/// (tool/VastuCompass.kt, magnetic north like a hand-held Vastu compass). Everything works offline.
const _centre = 16;
const _icons = <String, IconData>{
  'door': Icons.door_front_door_outlined, 'kitchen': Icons.soup_kitchen_outlined, 'pooja': Icons.temple_hindu_outlined, 'master': Icons.king_bed_outlined, 'kids': Icons.child_care,
  'guest': Icons.luggage_outlined, 'living': Icons.weekend_outlined, 'dining': Icons.dining_outlined, 'study': Icons.menu_book_outlined, 'toilet': Icons.wc_outlined,
  'septic': Icons.propane_tank_outlined, 'bore': Icons.water_drop_outlined, 'tank': Icons.water_outlined, 'stairs': Icons.stairs_outlined, 'locker': Icons.lock_outline,
  'store': Icons.inventory_2_outlined, 'electric': Icons.electrical_services, 'washing': Icons.local_laundry_service_outlined, 'dustbin': Icons.delete_outline, 'tulsi': Icons.local_florist_outlined};
const _label = {'g': 'सही दिशा', 'o': 'चल सकता है', 'b': 'गलत दिशा'};
const _mark = {'g': Icons.check, 'o': Icons.remove, 'b': Icons.close};
const _ring = {'g': Color(0xFF1D8F4D), 'o': Color(0xFFE0A526), 'b': Color(0xFFC93A34)};
Color _ink(String v, bool dark) => dark ? const {'g': Color(0xFF4FD287), 'o': Color(0xFFF5BD4F), 'b': Color(0xFFFF8B80)}[v]! : const {'g': Color(0xFF0B7A3B), 'o': Color(0xFF935600), 'b': Color(0xFFC02222)}[v]!;
Color _soft(String v, bool dark) => dark ? const {'g': Color(0xFF12331F), 'o': Color(0xFF392A0C), 'b': Color(0xFF3E1917)}[v]! : const {'g': Color(0xFFDFF3E6), 'o': Color(0xFFFDEECD), 'b': Color(0xFFFCE2DF)}[v]!;
String _deg(double x) { final s = (x % 360).toStringAsFixed(1); return s.endsWith('.0') ? s.substring(0, s.length - 2) : s; }
double _norm(double d) => (d % 360 + 360) % 360;
double _gap(double a, double b) => ((a - b + 540) % 360 - 180);

/// The rules, pure and testable.
class VastuRules {
  final Map d; late final List<Map> zones, rooms; late final List<String> padas, devtas; late final Map elements;
  VastuRules(this.d) { zones = List<Map>.from(d['zones']); rooms = List<Map>.from(d['rooms']); padas = List<String>.from(d['padas']); devtas = List<String>.from(d['devtas']); elements = d['elements'] as Map; }
  static VastuRules? _cache;
  static Future<VastuRules> load() async => _cache ??= VastuRules(jsonDecode(await rootBundle.loadString('assets/vastu.json')) as Map);
  /// 16 zones of 22.5° (north zone is centred on 0°); 32 padas of 11.25° counted from 0°.
  static int zoneAt(double h) => ((_norm(h) + 11.25) ~/ 22.5) % 16;
  static int padaAt(double h) => (_norm(h) ~/ 11.25) % 32;
  Map room(String id) => rooms.firstWhere((r) => r['id'] == id);
  String verdict(String id, double h, bool centre) => id == 'door' ? (centre ? 'b' : (d['door'] as String)[padaAt(h)]) : (room(id)['v'] as String)[centre ? _centre : zoneAt(h)];
  static const _doors = [(337.5, 11.25, 'उत्तर की दीवार, पद N3, N4, N5'), (67.5, 90.0, 'पूर्व की दीवार, पद E3, E4'), (157.5, 180.0, 'दक्षिण की दीवार, पद S3, S4'), (247.5, 270.0, 'पश्चिम की दीवार, पद W3, W4')];
  /// Right places for a thing, nearest first: (centre degree, name, degree range).
  List<(double, String, String)> best(String id, double h) {
    final l = <(double, String, String)>[];
    if (id == 'door') { for (final x in _doors) { l.add((_norm(x.$1 + _norm(x.$2 - x.$1) / 2), x.$3, '${_deg(x.$1)}° – ${_deg(x.$2)}°')); } }
    else { final v = room(id)['v'] as String; for (var i = 0; i < 16; i++) { if (v[i] == 'g') l.add((i * 22.5, '${zones[i]['name']} · ${zones[i]['code']}', range(i))); } }
    l.sort((a, b) => _gap(a.$1, h).abs().compareTo(_gap(b.$1, h).abs())); return l;
  }
  static String range(int zone) => '${_deg(_norm(zone * 22.5 - 11.25))}° – ${_deg(zone * 22.5 + 11.25)}°';
  /// What to do: (kind, text). A remedy with a metal strip is left out for a toilet in the north-east.
  List<(String, String)> remedies(String id, int zone) {
    final r = room(id); final e = elements[zones[zone]['el']] as Map; final el = zones[zone]['el'];
    final slab = zone == 2 ? 'पीले' : (el == 'जल' || el == 'वायु') ? 'हरे' : 'पीले';
    return [for (final f in r['fix'] as List) if (!(id == 'toilet' && zone == 2 && '${f['text']}'.contains('{m}')))
      ('${f['kind']}', '${f['text']}'.replaceAll('{m}', '${e['metal']}').replaceAll('{r}', '${e['shade']}').replaceAll('{k}', slab))];
  }
}

class VastuPage extends StatefulWidget {
  final bool canGrant; const VastuPage({super.key, this.canGrant = false});
  @override State<VastuPage> createState() => _VastuState();
}

class _VastuState extends State<VastuPage> with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  static const _ch = EventChannel('sdi/compass'); static const _store = FlutterSecureStorage();
  VastuRules? r; int tab = 0; String id = 'door'; bool centre = false;
  final head = ValueNotifier<double>(0); final sector = ValueNotifier<int>(0);      // heading (every frame) · pada (panel rebuilds only when it changes)
  final up = ValueNotifier<Offset>(Offset.zero); final hint = ValueNotifier<String>('Compass चालू हो रहा है…');
  StreamSubscription? sub; Timer? silent; late final Ticker tick; double target = 0; bool live = false, got = false, noSensor = false; DateTime hintAt = DateTime(2000); double? drag;
  List<Map> home = []; final chipKeys = <String, GlobalKey>{};

  @override void initState() { super.initState(); WidgetsBinding.instance.addObserver(this); tick = createTicker(_frame); _init(); }
  Future<void> _init() async {
    final x = await VastuRules.load(); String? h; try { h = await _store.read(key: 'vastu_home'); } catch (_) {}
    if (!mounted) return;
    setState(() { r = x; if (h != null) { try { home = [for (final m in jsonDecode(h) as List) if (x.rooms.any((q) => q['id'] == m['id'])) {'id': m['id'], 'd': (m['d'] as num).toDouble(), 'c': m['c'] == true}]; } catch (_) {} } });
    start();
  }
  @override void dispose() { WidgetsBinding.instance.removeObserver(this); sub?.cancel(); silent?.cancel(); tick.dispose(); head.dispose(); sector.dispose(); up.dispose(); hint.dispose(); super.dispose(); }
  bool _resume = false;
  @override void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused && live) { _resume = true; stop(quiet: true); }
    if (s == AppLifecycleState.resumed && _resume) { _resume = false; start(); }
  }

  // ---------------- sensor
  void start() {
    if (live || !mounted) return;
    setState(() { live = true; got = false; centre = false; }); hint.value = 'Compass चालू हो रहा है…';
    sub = _ch.receiveBroadcastStream().listen(_onSensor, onError: (_) => _none(), cancelOnError: true);
    silent?.cancel(); silent = Timer(const Duration(seconds: 4), () { if (!got) _none(); });
  }
  void _none() { if (!mounted) return; stop(quiet: true); setState(() => noSensor = true); hint.value = 'इस फोन में compass sensor नहीं मिला। चक्र को उँगली से घुमाकर डिग्री डालें।'; }
  void stop({bool quiet = false}) {
    if (!live) return; sub?.cancel(); sub = null; silent?.cancel(); if (tick.isActive) tick.stop();
    if (mounted) { setState(() => live = false); if (!quiet) hint.value = 'Reading ${head.value.floor()}° पर रुकी है। अब चक्र उँगली से भी घूमेगा।'; }
  }
  void _onSensor(dynamic e) {
    if (!live || e is! Map) return; final h = (e['h'] as num).toDouble(); target = _norm(h);
    if (!got) { got = true; silent?.cancel(); if (noSensor) setState(() => noSensor = false); _set(target); tick.start(); }
    final x = (e['x'] as num).toDouble(), y = (e['y'] as num).toDouble(), z = (e['z'] as num).toDouble(); up.value = Offset(x, -y);
    final a = (e['a'] as num?)?.toDouble() ?? -1, f = (e['f'] as num?)?.toDouble() ?? 0, st = (e['s'] as num?)?.toInt() ?? 3; final now = DateTime.now();
    if (now.difference(hintAt).inMilliseconds < 700) return; hintAt = now;
    hint.value = f > 0 && (f < 20 || f > 75) ? 'पास में लोहा या magnet है, reading गलत हो सकती है। थोड़ा दूर जाएँ, magnet वाला cover हटाएँ।'
      : st <= 1 || a > 20 ? 'फोन को हवा में 8 के आकार में घुमाएँ, compass ठीक हो जाएगा।'
      : z < .93 ? 'फोन को समतल पकड़ें, बुलबुला बीच में लाएँ।'
      : a >= 0 ? 'फोन समतल है · फ़र्क लगभग ±${max(1, a.round())}°' : 'फोन समतल है · reading सही है';
  }
  /// Needle movement: slow for small trembling, quick for real turns.
  void _frame(Duration _) { final g = _gap(target, head.value); if (g.abs() < .12) return; _set(head.value + g * (g.abs() > 25 ? .28 : g.abs() > 4 ? .16 : .08)); }
  void _set(double d) { head.value = _norm(d); final p = VastuRules.padaAt(head.value); if (p != sector.value) { sector.value = p; if (live && got) HapticFeedback.selectionClick(); } }
  void _manual(double d) { stop(quiet: true); setState(() => centre = false); _set(d); if (!noSensor) hint.value = 'हाथ से चुनी हुई दिशा। फोन के साथ घुमाने के लिए नीचे का बटन दबाएँ।'; }

  // ---------------- my house
  Future<void> _save() async { try { await _store.write(key: 'vastu_home', value: jsonEncode(home)); } catch (_) {} }
  void _add() { setState(() => home.add({'id': id, 'd': double.parse(head.value.toStringAsFixed(1)), 'c': centre})); _save(); toast(context, '${r!.room(id)['name']} “मेरा घर” में जुड़ गया ✓'); }
  String _where(Map h) => h['c'] == true ? 'घर का बीच' : '${r!.zones[VastuRules.zoneAt(h['d'])]['name']} · ${(h['d'] as double).floor()}°';
  void _share() {
    final t = StringBuffer('वास्तु रिपोर्ट · ${Brand.company}\n');
    for (final h in home) { final v = r!.verdict(h['id'], h['d'], h['c']); t.write('\n${const {'g': '✅', 'o': '🟡', 'b': '❌'}[v]} ${r!.room(h['id'])['name']}: ${_where(h)}, ${_label[v]}'); if (v == 'b') { final b = r!.best(h['id'], h['d']).first; t.write('\n   सही जगह: ${b.$2} (${b.$3})'); } }
    launchUrl(Uri.parse('https://wa.me/?text=${Uri.encodeComponent(t.toString())}'), mode: LaunchMode.externalApplication);
  }
  void _pick(String x) { setState(() => id = x); WidgetsBinding.instance.addPostFrameCallback((_) { final k = chipKeys[x]?.currentContext; if (k == null) return;
    Scrollable.of(k).position.ensureVisible(k.findRenderObject()!, alignment: .5, duration: const Duration(milliseconds: 250)); });   // only the row of rooms moves, never the page
   }

  // ---------------- UI
  @override Widget build(BuildContext c) {
    final x = r; final tabs = [(Icons.explore_outlined, Icons.explore, 'चक्र'), (Icons.grid_view_outlined, Icons.grid_view_rounded, 'कमरे'), (Icons.home_outlined, Icons.home_rounded, 'मेरा घर'), (Icons.menu_book_outlined, Icons.menu_book, 'ज्ञान'), if (widget.canGrant) (Icons.manage_accounts_outlined, Icons.manage_accounts, 'किसको दें')];
    return Scaffold(
      appBar: AppBar(backgroundColor: Brand.navy, foregroundColor: Colors.white, surfaceTintColor: Colors.transparent, iconTheme: const IconThemeData(color: Colors.white), title: const Text('Vastu Compass', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800))),
      body: x == null ? const Center(child: CircularProgressIndicator()) : switch (tab) { 0 => _chakra(c, x), 1 => _rooms(c, x), 2 => _house(c, x), 3 => _guide(c, x), _ => const VastuAccess() },
      bottomNavigationBar: NavigationBar(selectedIndex: tab, onDestinationSelected: (i) => setState(() => tab = i), destinations: [for (final t in tabs) NavigationDestination(icon: Icon(t.$1), selectedIcon: Icon(t.$2), label: t.$3)]));
  }

  Widget _chakra(BuildContext c, VastuRules x) => ListView(key: const PageStorageKey('vastu_chakra'), padding: EdgeInsets.zero, children: [
    Container(color: Brand.navy, padding: const EdgeInsets.fromLTRB(12, 4, 12, 16), child: Constrained(max: 520, child: Column(children: [
      LayoutBuilder(builder: (c, box) => _dial(x, min(box.maxWidth, max(300.0, MediaQuery.of(c).size.height * .5)))),
      const SizedBox(height: 8),
      SizedBox(width: double.infinity, height: 50, child: FilledButton.icon(key: const ValueKey('vastu_live'), style: FilledButton.styleFrom(backgroundColor: live ? Colors.white : Brand.orange, foregroundColor: live ? Brand.navy : Colors.white),
        onPressed: () => live ? stop() : start(), icon: Icon(live ? Icons.pause_rounded : Icons.screen_rotation_alt_outlined), label: Text(live ? 'यहीं रोकें' : 'फोन के साथ घुमाएँ', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)))),
      Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: ValueListenableBuilder<String>(valueListenable: hint, builder: (_, h, __) => Text(h, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFC3CFE8), fontSize: 13.5)))),
      Row(children: [_ghost('− 1°', () => _manual(head.value.roundToDouble() - 1)), const SizedBox(width: 6), Expanded(child: _ghost('घर का बीच', () { stop(quiet: true); setState(() => centre = !centre); }, on: centre)), const SizedBox(width: 6),
        Expanded(flex: 2, child: _ghost('सही दिशा दिखाओ', () { final b = x.best(id, head.value); final now = !centre && x.verdict(id, head.value, false) == 'g'; _manual((now && b.length > 1 ? b[1] : b.first).$1); })), const SizedBox(width: 6), _ghost('+ 1°', () => _manual(head.value.roundToDouble() + 1))]),
      const SizedBox(height: 12),
      SizedBox(height: 44, child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final m in x.rooms) Padding(key: chipKeys.putIfAbsent('${m['id']}', GlobalKey.new), padding: const EdgeInsets.only(right: 8), child: Material(color: m['id'] == id ? Colors.white : const Color(0x24FFFFFF), borderRadius: BorderRadius.circular(22),
        child: InkWell(borderRadius: BorderRadius.circular(22), onTap: () => _pick(m['id']), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: Row(children: [Icon(_icons[m['id']], size: 20, color: m['id'] == id ? Brand.navy : Colors.white), const SizedBox(width: 7), Text('${m['name']}', style: TextStyle(color: m['id'] == id ? Brand.navy : Colors.white, fontWeight: m['id'] == id ? FontWeight.w800 : FontWeight.w500))])))))]))),
    ]))),
    Padding(padding: const EdgeInsets.fromLTRB(16, 18, 16, 28), child: Constrained(child: ValueListenableBuilder<int>(valueListenable: sector, builder: (c, _, __) => _detail(c, x)))),
  ]);
  Widget _ghost(String t, VoidCallback f, {bool on = false}) => SizedBox(height: 44, child: OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(52, 44), padding: const EdgeInsets.symmetric(horizontal: 8), foregroundColor: Colors.white, backgroundColor: on ? Brand.orange : null, side: BorderSide(color: on ? Brand.orange : const Color(0x55FFFFFF)), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))), onPressed: f, child: FittedBox(child: Text(t))));

  Widget _dial(VastuRules x, double size) {
    double ang(Offset p) => atan2(p.dy - size / 2, p.dx - size / 2) * 180 / pi;
    final face = RepaintBoundary(child: CustomPaint(size: Size.square(size), painter: _RingPainter(x, id, Theme.of(context).textTheme.bodyMedium!)));
    Widget dial = SizedBox(width: size, height: size + 14, child: Stack(alignment: Alignment.topCenter, children: [
      Positioned(top: 14, child: ValueListenableBuilder<double>(valueListenable: head, child: face, builder: (_, h, w) => Transform.rotate(angle: -h * pi / 180, child: Opacity(opacity: centre ? .35 : 1, child: w)))),
      Positioned(top: 14, child: SizedBox(width: size, height: size, child: Center(child: Container(width: size * .41, height: size * .41, alignment: Alignment.center, decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xFFFDFCF9)), child: ValueListenableBuilder<double>(valueListenable: head, builder: (_, h, __) => _hub(x, h, size)))))),
      CustomPaint(size: Size(30, size * .045 + 14), painter: _Needle()),
      if (live && got) Positioned(right: 0, bottom: 0, child: ValueListenableBuilder<Offset>(valueListenable: up, builder: (_, o, __) { final d = min(1.0, o.distance / .5); final p = o.distance == 0 ? Offset.zero : o / o.distance * d * 14; final flat = o.distance < .22;
        return Container(width: 46, height: 46, decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0xFF0A1530), border: Border.all(color: Colors.white, width: 2)), child: Stack(alignment: Alignment.center, children: [Container(width: 18, height: 18, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white54))), Transform.translate(offset: p, child: Container(width: 13, height: 13, decoration: BoxDecoration(shape: BoxShape.circle, color: flat ? const Color(0xFF4FD287) : const Color(0xFFF5BD4F))))])); })),
    ]));
    if (live) return dial;   // while live the page scrolls normally; stopped → the finger turns the chakra
    return RawGestureDetector(gestures: {EagerGestureRecognizer: GestureRecognizerFactoryWithHandlers<EagerGestureRecognizer>(EagerGestureRecognizer.new, (_) {})},
      child: Listener(behavior: HitTestBehavior.opaque, onPointerDown: (e) => drag = ang(e.localPosition - const Offset(0, 14)), onPointerUp: (_) => drag = null, onPointerCancel: (_) => drag = null,
        onPointerMove: (e) { if (drag == null) return; final a = ang(e.localPosition - const Offset(0, 14)); final g = _gap(a, drag!); drag = a; if (centre) setState(() => centre = false); _set(head.value - g); }, child: dial));
  }
  Widget _hub(VastuRules x, double h, double size) {
    final v = x.verdict(id, h, centre); final k = size / 360; final z = x.zones[VastuRules.zoneAt(h)];
    return Column(mainAxisSize: MainAxisSize.min, children: [
      Text(centre ? 'घर का बीच' : ' ${h.floor()}°', style: TextStyle(color: Brand.navy, fontSize: (centre ? 21 : 45) * k, height: 1.1, fontWeight: FontWeight.w800, fontFeatures: const [FontFeature.tabularFigures()])),
      Text(centre ? 'ब्रह्मस्थान' : '${z['code']} · ${x.padas[VastuRules.padaAt(h)]}', style: TextStyle(color: Brand.navy, fontSize: 17 * k, fontWeight: FontWeight.w700)),
      Text(_label[v]!, style: TextStyle(color: _ink(v, false), fontSize: 14.5 * k, fontWeight: FontWeight.w800))]);
  }

  /// Verdict, where to move it, remedies and facts of the direction.
  Widget _detail(BuildContext c, VastuRules x) {
    final h = head.value; final z = centre ? _centre : VastuRules.zoneAt(h); final p = VastuRules.padaAt(h); final v = x.verdict(id, h, centre); final m = x.room(id); final zone = x.zones[z]; final e = x.elements[zone['el']] as Map;
    final dark = Theme.of(c).brightness == Brightness.dark; final muted = Theme.of(c).colorScheme.onSurfaceVariant; final best = x.best(id, h); final special = v == 'g' ? null : (m['special'] as Map)['$z']; final lord = (x.d['lords'] as List)[((h / 45).round()) % 8] as List;
    Widget line(String k, String t, {bool bold = false}) => Container(decoration: BoxDecoration(border: Border(top: BorderSide(color: Theme.of(c).dividerColor.withValues(alpha: .5)))), padding: const EdgeInsets.symmetric(vertical: 11), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [SizedBox(width: 92, child: Text(k, style: TextStyle(fontSize: 13, color: muted, fontWeight: FontWeight.w600))), Expanded(child: Text(t, style: TextStyle(fontSize: 15.5, height: 1.45, fontWeight: bold ? FontWeight.w700 : null)))]));
    Widget fact(String k, String t) => SizedBox(width: 150, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(k, style: TextStyle(fontSize: 13, color: muted)), Text(t, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700))]));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(color: _soft(v, dark), borderRadius: BorderRadius.circular(18)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [_dot(v, dark), const SizedBox(width: 10), Expanded(child: Text('${m['name']}: ${_label[v]}', style: TextStyle(fontSize: 21, height: 1.25, fontWeight: FontWeight.w800, color: _ink(v, dark))))]),
        const SizedBox(height: 8), Text('${zone['name']}${centre ? '' : ' · ${x.padas[p]}'}', style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)), Text('${m['why']}${id == 'door' && !centre && v == 'o' ? ' इस पद पर वास्तु सलाहकार एक राय नहीं रखते।' : ''}', style: const TextStyle(fontSize: 15, height: 1.45))])),
      if (v != 'g') Container(margin: const EdgeInsets.only(top: 14), padding: const EdgeInsets.all(16), decoration: BoxDecoration(color: dark ? Brand.navy2 : Brand.navy, borderRadius: BorderRadius.circular(16)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('सबसे पक्का हल: यहाँ ले जाएँ', style: TextStyle(color: Color(0xFFD3DCF0), fontSize: 14)), Text(best.first.$2, style: const TextStyle(color: Colors.white, fontSize: 19, height: 1.35, fontWeight: FontWeight.w800)), Text('${best.first.$3}${best.length > 1 ? '\nदूसरा विकल्प: ${best[1].$2}, ${best[1].$3}' : ''}', style: const TextStyle(color: Color(0xFFD3DCF0), fontSize: 14.5, height: 1.5))])),
      const SizedBox(height: 20), Text(v == 'g' ? 'इसे अच्छा बनाए रखें' : v == 'o' ? 'और बेहतर करने के उपाय' : 'जगह न बदल सके तो ये उपाय करें', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), const SizedBox(height: 6),
      if (special != null) line('खास इस दिशा के लिए', '$special', bold: true),
      for (final f in x.remedies(id, z)) line(f.$1, f.$2), line('सही तरीका', '${m['use']}।'),
      const SizedBox(height: 14), const Text('इस दिशा की जानकारी', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      Wrap(spacing: 12, runSpacing: 12, children: [fact('अर्थ', '${zone['mean']}'), fact('तत्व', '${zone['el']}'), if (centre) fact('देवता', 'ब्रह्मा') else ...[fact('दिशा के देवता', '${lord[0]}'), fact('ग्रह', '${lord[1]}'), fact('पद के देवता', '${x.devtas[p]} (${x.padas[p]})')], fact('रंग', '${e['shade']}'), fact('धातु', '${e['metal']}')]),
      const SizedBox(height: 20), SizedBox(height: 52, child: FilledButton.icon(onPressed: _add, icon: const Icon(Icons.add_home_outlined), label: const Text('“मेरा घर” में जोड़ें'))),
    ]);
  }
  Widget _dot(String v, bool dark) => Container(width: 30, height: 30, decoration: BoxDecoration(shape: BoxShape.circle, color: _ink(v, dark)), child: Icon(_mark[v], size: 20, color: dark ? Colors.black : Colors.white));

  Widget _rooms(BuildContext c, VastuRules x) {
    final dark = Theme.of(c).brightness == Brightness.dark;
    return ListView(key: const PageStorageKey('vastu_rooms'), padding: const EdgeInsets.fromLTRB(16, 16, 16, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('क्या जाँचना है?', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)), const SizedBox(height: 12),
      GridView.extent(maxCrossAxisExtent: 130, mainAxisSpacing: 8, crossAxisSpacing: 8, childAspectRatio: 1.12, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), children: [for (final m in x.rooms) Material(color: m['id'] == id ? Brand.navy : Theme.of(c).colorScheme.surfaceContainerHighest.withValues(alpha: .55), borderRadius: BorderRadius.circular(16),
        child: InkWell(borderRadius: BorderRadius.circular(16), onTap: () => setState(() => id = m['id']), child: Padding(padding: const EdgeInsets.all(6), child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(_icons[m['id']], color: Brand.orange, size: 27), const SizedBox(height: 6), Text('${m['name']}', maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: TextAlign.center, style: TextStyle(fontSize: 13, height: 1.2, fontWeight: FontWeight.w700, color: m['id'] == id ? Colors.white : null))]))))]),
      const SizedBox(height: 22), Text('${x.room(id)['name']} किस दिशा में है?', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), const SizedBox(height: 10),
      ValueListenableBuilder<int>(valueListenable: sector, builder: (c, _, __) {
        Widget cell(String v, String t, String? s, bool on, VoidCallback f) => Material(color: _soft(v, dark), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: on ? BorderSide(color: Theme.of(c).colorScheme.onSurface, width: 2.5) : BorderSide.none), child: InkWell(borderRadius: BorderRadius.circular(12), onTap: f, child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(_mark[v], size: 15, color: _ink(v, dark)), const SizedBox(width: 3), Text(t, style: TextStyle(fontWeight: FontWeight.w800, color: _ink(v, dark)))]), if (s != null) Text(s, style: TextStyle(fontSize: 12.5, color: _ink(v, dark)))])));
        String zv(int i) { if (id != 'door') return (x.room(id)['v'] as String)[i]; final a = x.verdict('door', i * 22.5 - 5, false), b = x.verdict('door', i * 22.5 + 5, false); return a == b ? a : (a == 'g' || b == 'g') ? 'g' : 'o'; }
        final z = VastuRules.zoneAt(head.value);
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          GridView.count(crossAxisCount: 4, mainAxisSpacing: 7, crossAxisSpacing: 7, childAspectRatio: 1.5, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), children: [for (var i = 0; i < 16; i++) cell(zv(i), '${x.zones[i]['code']}', '${_deg(i * 22.5)}°', !centre && z == i, () => _manual(i * 22.5 + (id == 'door' ? 5 : 0)))]),
          const SizedBox(height: 7), SizedBox(height: 46, child: cell(id == 'door' ? 'b' : (x.room(id)['v'] as String)[_centre], 'घर का बीच', null, centre, () { stop(quiet: true); setState(() => centre = true); })),
          if (id == 'door' && !centre) ...[const SizedBox(height: 16), const Text('दरवाज़े का सटीक पद', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)), const SizedBox(height: 8), Row(children: [for (final p in [(z * 2 + 31) % 32, z * 2]) Expanded(child: Padding(padding: const EdgeInsets.only(right: 7), child: SizedBox(height: 58, child: cell((x.d['door'] as String)[p], '${x.padas[p]} ${x.devtas[p]}', '${_deg(p * 11.25)}° – ${_deg(p * 11.25 + 11.25)}°', VastuRules.padaAt(head.value) == p, () => _manual(p * 11.25 + 5.6)))))])],
          const SizedBox(height: 20), _detail(c, x)]);
      }),
    ]))]);
  }

  Widget _house(BuildContext c, VastuRules x) {
    final dark = Theme.of(c).brightness == Brightness.dark; const ord = {'b': 0, 'o': 1, 'g': 2};
    final l = [for (final h in home) (h, x.verdict(h['id'], h['d'], h['c']))]..sort((a, b) => ord[a.$2]!.compareTo(ord[b.$2]!)); int n(String v) => l.where((q) => q.$2 == v).length;
    return ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('मेरे घर की रिपोर्ट', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
      if (l.isEmpty) ...[const SizedBox(height: 10), const Text('अभी कुछ नहीं जोड़ा। घर के बीच में खड़े हों, फोन कमरे की ओर करें और “मेरा घर में जोड़ें” दबाएँ। यह रिपोर्ट इसी फोन में रहती है।', style: TextStyle(fontSize: 15.5, height: 1.5)), const SizedBox(height: 16), FilledButton(onPressed: () => setState(() => tab = 0), child: const Text('चक्र खोलें'))]
      else ...[
        const SizedBox(height: 14), Row(children: [for (final (v, t) in [('b', 'गलत'), ('o', 'चलेगा'), ('g', 'सही')]) Expanded(child: Container(margin: const EdgeInsets.only(right: 8), padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10), decoration: BoxDecoration(color: _soft(v, dark), borderRadius: BorderRadius.circular(16)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${n(v)}', style: TextStyle(fontSize: 32, height: 1.1, fontWeight: FontWeight.w800, color: _ink(v, dark))), Text(t, style: TextStyle(fontWeight: FontWeight.w700, color: _ink(v, dark)))])))]),
        const SizedBox(height: 12),
        for (final (h, v) in l) ListTile(contentPadding: EdgeInsets.zero, leading: _dot(v, dark), title: Text('${x.room(h['id'])['name']}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text('${_where(h)}${v == 'b' ? ' · उपाय देखें' : ''}'),
          onTap: () { _manual(h['d']); setState(() { centre = h['c'] == true; tab = 0; }); _pick(h['id']); }, trailing: IconButton(tooltip: 'हटाएँ', icon: const Icon(Icons.close), onPressed: () { final i = home.indexOf(h); setState(() => home.removeAt(i)); _save(); ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: const Text('हटा दिया'), action: SnackBarAction(label: 'वापस लाएँ', onPressed: () { if (mounted) { setState(() => home.insert(min(i, home.length), h)); _save(); } }))); })),
        const SizedBox(height: 14), SizedBox(height: 50, child: FilledButton.icon(onPressed: _share, icon: const Icon(Icons.share_outlined), label: const Text('WhatsApp पर भेजें'))),
        TextButton(onPressed: () async { final ok = await showDialog<bool>(context: c, builder: (d) => AlertDialog(title: const Text('पूरी रिपोर्ट हटाएँ?'), actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('नहीं')), FilledButton(onPressed: () => Navigator.pop(d, true), child: const Text('हटाएँ'))])); if (ok == true && mounted) { setState(() => home = []); _save(); } }, child: const Text('खाली करें'))],
    ]))]);
  }

  Widget _guide(BuildContext c, VastuRules x) {
    Widget head(String t) => Padding(padding: const EdgeInsets.fromLTRB(0, 22, 0, 8), child: Text(t, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)));
    Widget row(String a, String b) => Padding(padding: const EdgeInsets.symmetric(vertical: 7), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [SizedBox(width: 124, child: Text(a, style: const TextStyle(fontWeight: FontWeight.w800))), Expanded(child: Text(b, style: const TextStyle(height: 1.4)))]));
    const steps = ['घर के ठीक बीच में खड़े हों। यही ब्रह्मस्थान है।', 'फोन समतल पकड़ें, बुलबुला बीच में हो। magnet वाला cover निकाल दें।', 'फोन को हवा में 8 के आकार में घुमाएँ, इससे sensor ठीक होता है।', 'फोन का ऊपरी सिरा कमरे के बीच की ओर करें और “यहीं रोकें” दबाएँ।', 'तीन बार नापें। 5° से ज़्यादा फ़र्क आए तो लोहे, सरिये, गाड़ी और बिजली के बोर्ड से दूर जाकर फिर नापें।'];
    return ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('सही reading कैसे लें', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)), const SizedBox(height: 8),
      for (final (i, s) in steps.indexed) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [SizedBox(width: 26, child: Text('${i + 1}.', style: const TextStyle(fontWeight: FontWeight.w800, color: Brand.orange))), Expanded(child: Text(s, style: const TextStyle(fontSize: 15.5, height: 1.45)))])),
      head('हर चीज़ की सबसे अच्छी दिशा'), for (final m in x.rooms) row('${m['name']}', m['id'] == 'door' ? 'N3, N4, N5 · E3, E4 · S3, S4 · W3, W4' : [for (var i = 0; i < 16; i++) if ((m['v'] as String)[i] == 'g') x.zones[i]['code']].join(', ')),
      head('पाँच तत्व, रंग और धातु'), for (final e in x.elements.entries) row('${e.key}', '${[for (var i = 0; i < 16; i++) if (x.zones[i]['el'] == e.key) x.zones[i]['code']].join(', ')}\n${e.value['shade']} · ${e.value['metal']}'),
      head('आठ दिशाएँ, देवता और ग्रह'), for (var i = 0; i < 8; i++) row('${x.zones[i * 2]['code']} · ${i * 45}°', '${x.zones[i * 2]['name']}\n${(x.d['lords'] as List)[i][0]} · ${(x.d['lords'] as List)[i][1]}'),
      const SizedBox(height: 18), Text('ये नियम प्रचलित वास्तु परंपरा से हैं, विज्ञान से सिद्ध नहीं। अलग सलाहकारों में मतभेद होता है। अंतिम फ़ैसले से पहले असली compass से मिलाएँ। तोड़फोड़, बिजली, गैस और ढाँचे का काम इंजीनियर से पूछकर ही करें।', style: TextStyle(fontSize: 14, height: 1.5, color: Theme.of(c).colorScheme.onSurfaceVariant)),
    ]))]);
  }
}

class _Needle extends CustomPainter {
  @override void paint(Canvas c, Size s) { final p = Path()..moveTo(s.width / 2, s.height)..lineTo(2, 2)..quadraticBezierTo(s.width / 2, -2, s.width - 2, 2)..close(); c.drawPath(p, Paint()..color = Brand.orange); c.drawPath(p, Paint()..style = PaintingStyle.stroke..strokeWidth = 2..color = Brand.navy); }
  @override bool shouldRepaint(_) => false;
}

/// The turning face: degree marks, 16 directions, 32 padas coloured for the chosen thing, and the five elements.
class _RingPainter extends CustomPainter {
  final VastuRules x; final String id; final TextStyle font; _RingPainter(this.x, this.id, this.font);
  @override bool shouldRepaint(_RingPainter o) => o.id != id;
  @override void paint(Canvas c, Size s) {
    final m = s.width / 2, k = s.width / 392; final o = Offset(m, m); double rad(double a) => (a - 90) * pi / 180;
    Offset pt(double r, double a) => o + Offset(cos(rad(a)), sin(rad(a))) * r * k;
    Paint fill(Color q) => Paint()..color = q; Paint line(Color q, double w) => Paint()..color = q..strokeWidth = w * k;
    void seg(double r1, double r2, double a, double b, Color q) { final sw = (b - a) * pi / 180; c.drawPath(Path()..arcTo(Rect.fromCircle(center: o, radius: r2 * k), rad(a), sw, true)..arcTo(Rect.fromCircle(center: o, radius: r1 * k), rad(b), -sw, false)..close(), fill(q)); }
    void text(String t, double r, double a, double size, Color q, FontWeight w) { final tp = TextPainter(text: TextSpan(text: t, style: font.copyWith(color: q, fontSize: size * k, fontWeight: w, height: 1.1, letterSpacing: 0)), textDirection: TextDirection.ltr)..layout(); c.save(); final p = pt(r, a); c.translate(p.dx, p.dy); c.rotate(a * pi / 180); tp.paint(c, Offset(-tp.width / 2, -tp.height / 2)); c.restore(); }
    const paper = Color(0xFFFDFCF9);
    c.drawCircle(o, 195 * k, fill(Brand.orange)); c.drawCircle(o, 191 * k, fill(Brand.navy)); c.drawCircle(o, 186 * k, fill(paper));
    for (var i = 0; i < 72; i++) { c.drawLine(pt(185, i * 5), pt(i.isEven ? 178 : 181, i * 5), line(Brand.navy, 1)); }
    for (var i = 0; i < 16; i++) { final b = i % 4 == 0; text('${x.zones[i]['code']}', 162, i * 22.5, b ? 25 : i.isOdd ? 13 : 17, i == 0 ? const Color(0xFFD0471B) : Brand.navy, FontWeight.w800); }
    for (var p = 0; p < 32; p++) { final a = p * 11.25, v = x.verdict(id, a + 5, false); seg(112, 146, a, a + 11.25, _ring[v]!); text(x.padas[p], 129, a + 5.625, 14, v == 'o' ? const Color(0xFF1B1400) : Colors.white, FontWeight.w700); }
    for (var p = 0; p < 32; p++) { c.drawLine(pt(112, p * 11.25), pt(146, p * 11.25), line(paper, id == 'door' || p.isOdd ? 2 : .6)); }
    for (var i = 0; i < 16; i++) { final h = '${(x.elements[x.zones[i]['el']] as Map)['color']}'; seg(86, 109, i * 22.5 - 11.35, i * 22.5 + 11.35, Color(int.parse('FF${h.substring(1)}', radix: 16))); }
    for (final (a, t) in [(0.0, 'जल'), (90.0, 'वायु'), (157.5, 'अग्नि'), (225.0, 'पृथ्वी'), (292.5, 'आकाश')]) { text(t, 97.5, a, 14, Colors.white, FontWeight.w700); }
  }
}

/// Admin: who gets the Vastu Compass in the mobile app. One switch per person; the icon shows up on that person's phone by itself.
class VastuAccess extends StatefulWidget { const VastuAccess({super.key}); @override State<VastuAccess> createState() => _AccessState(); }
class _AccessState extends State<VastuAccess> {
  String q = ''; final busy = <int>{};
  Future<void> _set(Map u, bool on) async {
    final uid = u['user_id'] as int; setState(() { busy.add(uid); u['allowed'] = on; });
    try { final n = await Api.I.post('/vastu/access/$uid', {'allowed': on}); u['allowed'] = n['allowed']; if (mounted) toast(context, on ? '${u['name']} को Vastu Compass दे दिया ✓' : '${u['name']} से हटा दिया'); }
    catch (e) { u['allowed'] = !on; if (mounted) toast(context, '$e', error: true); }
    finally { if (mounted) setState(() => busy.remove(uid)); }
  }
  @override Widget build(BuildContext c) => Loader<List>(load: () async => List.from(await Api.I.get('/vastu/access')), builder: (c, d, _) {
    final l = d.cast<Map>().where((u) => q.isEmpty || '${u['name']} ${u['employee_code'] ?? ''} ${u['role']}'.toLowerCase().contains(q.toLowerCase())).toList(); final n = d.where((u) => u['allowed'] == true).length;
    return ListView(padding: const EdgeInsets.fromLTRB(14, 16, 14, 28), children: [Constrained(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('किसको Vastu Compass दिखे?', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)), const SizedBox(height: 4), Text('$n लोगों को चालू है। चालू करते ही उनके ऐप के Home पर icon आ जाएगा (ऐप दोबारा खोलने पर, या 5 मिनट में)।', style: TextStyle(fontSize: 14, height: 1.45, color: Theme.of(c).colorScheme.onSurfaceVariant)), const SizedBox(height: 12),
      TextField(onChanged: (v) => setState(() => q = v), decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'नाम या ID खोजें')), const SizedBox(height: 10),
      Card(child: Column(children: [for (final u in l) SwitchListTile(activeColor: Brand.orange, value: u['allowed'] == true, onChanged: u['locked'] == true || busy.contains(u['user_id']) ? null : (v) => _set(u, v),
        secondary: Avatar(name: '${u['name']}', url: u['photo_file_id'] == null ? null : Api.I.fileUrl('${u['photo_file_id']}'), size: 40), title: Text('${u['name']}', style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(u['locked'] == true ? '${u['role']} · हमेशा चालू' : [u['employee_code'], u['role']].where((x) => x != null).join(' · ')))])),
    ]))]);
  });
}
