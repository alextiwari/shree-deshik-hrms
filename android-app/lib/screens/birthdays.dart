import 'dart:io';
import 'dart:ui' as ui;
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import 'common.dart';

/// #40 — birthday card on app open (once a day, short chime) and HR birthday list with posters.
class BirthdayCards {
  static const _store = FlutterSecureStorage();
  static final _player = AudioPlayer();
  static bool _busy = false;

  static Future<void> chime() async { try { await _player.play(AssetSource('sounds/birthday.wav'), volume: 0.8); } catch (_) {} }

  /// Shows today's birthdays of colleagues (your own card is shown by Celebration). Once per day on this phone.
  static Future<void> check(BuildContext context) async {
    if (_busy) return; _busy = true;
    try {
      final r = Map<String, dynamic>.from(await Api.I.get('/birthdays/today'));
      final others = List.from(r['list'] ?? []).map((x) => Map<String, dynamic>.from(x)).where((x) => x['me'] != true).toList();
      if (others.isEmpty || !context.mounted) return;
      final key = 'bday_team_${r['date']}';
      if (await _store.read(key: key) == '1') return;
      await _store.write(key: key, value: '1');
      chime();
      if (!context.mounted) return;
      await showDialog(context: context, builder: (c) => Dialog(clipBehavior: Clip.antiAlias, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)), child: Container(
        decoration: const BoxDecoration(gradient: LinearGradient(colors: [Brand.navy, Color(0xFF0B1630)], begin: Alignment.topLeft, end: Alignment.bottomRight)),
        padding: const EdgeInsets.fromLTRB(20, 22, 20, 16), child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('🎈🎂🎁', style: TextStyle(fontSize: 40)), const SizedBox(height: 6),
          Text(L.t('Birthday today'), style: const TextStyle(color: Color(0xFFF2B544), fontSize: 22, fontWeight: FontWeight.w900)), const SizedBox(height: 12),
          for (final p in others.take(4)) Padding(padding: const EdgeInsets.only(bottom: 10), child: Row(children: [
            _photo(p, 26), const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${p['name']}', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
              if (p['designation'] != null) Text('${p['designation']}', style: const TextStyle(color: Colors.white70, fontSize: 12.5)),
            ])),
          ])),
          if (others.length > 4) Text('+${others.length - 4}', style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 4),
          Text(L.t('Do wish them today! 🎉'), textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 14)),
          const SizedBox(height: 14),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFF2B544), foregroundColor: Brand.navy), onPressed: () => Navigator.pop(c), child: Text(L.t('OK'))),
        ]))));
    } catch (_) {} finally { _busy = false; }
  }

  static Widget _photo(Map p, double r) => CircleAvatar(radius: r + 2, backgroundColor: const Color(0xFFF2B544), child: CircleAvatar(radius: r, backgroundColor: Brand.orange,
    backgroundImage: p['photo_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['photo_file_id']}')) : null,
    child: p['photo_file_id'] == null ? Text('${p['name']}'.trim().isEmpty ? '?' : '${p['name']}'.trim()[0].toUpperCase(), style: TextStyle(color: Colors.white, fontSize: r * 0.8, fontWeight: FontWeight.w900)) : null));

  /// Own photo for the personal birthday card (null when none).
  static Future<String?> myPhoto() async {
    try { final r = Map<String, dynamic>.from(await Api.I.get('/birthdays/today')); final me = List.from(r['list'] ?? []).firstWhere((x) => x['me'] == true, orElse: () => null); return me?['photo_file_id']?.toString(); } catch (_) { return null; }
  }
  static Future<bool> seenToday(String what) async { final k = 'seen_${what}_${DateTime.now().toIso8601String().substring(0, 10)}'; if (await _store.read(key: k) == '1') return true; await _store.write(key: k, value: '1'); return false; }
}

// ------------------------------------------------------------------ HR: list + poster
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

class BirthdaysPage extends StatelessWidget {
  const BirthdaysPage({super.key});
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t('Birthdays'))), body: Loader<Map>(load: () async => Map.from(await Api.I.get('/birthdays')), builder: (ctx, d, reload) {
    final list = List.from(d['upcoming'] ?? []);
    if (list.isEmpty) return Center(child: Text(L.t('No birthdays in the next 30 days')));
    return ListView(padding: const EdgeInsets.all(12), children: [for (final p in list) Card(child: ListTile(
      leading: BirthdayCards._photo(Map.from(p), 20),
      title: Text('${p['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text('${int.parse('${p['day']}'.substring(3, 5))} ${_months[int.parse('${p['day']}'.substring(0, 2)) - 1]} · ${p['days_left'] == 0 ? L.t('Today 🎂') : p['days_left'] == 1 ? L.t('Tomorrow') : '${p['days_left']} ${L.t('days')}'}'),
      trailing: const Icon(Icons.image_outlined, color: Brand.orange),
      onTap: () => Navigator.push(ctx, MaterialPageRoute(builder: (_) => PosterPage(p: Map<String, dynamic>.from(p)))),
    ))]);
  }));
}

class _Style { final List<Color> bg; final Color ink, accent; const _Style(this.bg, this.ink, this.accent); }
const _styles = [
  _Style([Color(0xFF14264B), Color(0xFF0B1630)], Colors.white, Color(0xFFF2B544)),
  _Style([Color(0xFFE06A37), Color(0xFF8E2E12)], Colors.white, Color(0xFFFFE3A3)),
  _Style([Color(0xFFFFF8EF), Color(0xFFFDE7D3)], Color(0xFF14264B), Color(0xFFE06A37)),
  _Style([Color(0xFF4B2A7B), Color(0xFF22103F)], Colors.white, Color(0xFFF7C948)),
  _Style([Color(0xFF0E7C7B), Color(0xFF06403F)], Colors.white, Color(0xFFFFD166)),
];
const _title = {'en': 'Happy Birthday', 'hi': 'जन्मदिन की शुभकामनाएँ', 'gu': 'જન્મદિવસની શુભેચ્છા'};
const _msgs = {
  'en': ['Warm wishes from the whole Shree Deshik Infra family. May this year bring you good health, happiness and success.', 'Thank you for building our foundation strong. Wishing you a year full of joy and new achievements.', 'May every brick of this new year be laid with happiness, health and success.', 'Your hard work inspires all of us. Have a wonderful birthday and a great year ahead!', 'Celebrating you today! Wishing you smiles, good health and many happy returns of the day.'],
  'hi': ['Shree Deshik Infra परिवार की ओर से जन्मदिन की हार्दिक शुभकामनाएँ। आपका यह साल सेहत, ख़ुशी और सफलता से भरा हो।', 'हमारी नींव मज़बूत करने के लिए धन्यवाद। आपका नया साल ख़ुशियों और नई उपलब्धियों से भरा हो।', 'नए साल की हर ईंट ख़ुशी, सेहत और सफलता से रखी जाए।', 'आपकी मेहनत हम सबको प्रेरणा देती है। जन्मदिन बहुत-बहुत मुबारक हो!', 'आज का दिन आपके नाम! ढेर सारी मुस्कान, अच्छी सेहत और लंबी उम्र की शुभकामनाएँ।'],
  'gu': ['Shree Deshik Infra પરિવાર તરફથી જન્મદિવસની હાર્દિક શુભેચ્છા. આ વર્ષ તમને આરોગ્ય, ખુશી અને સફળતા આપે.', 'અમારો પાયો મજબૂત કરવા બદલ આભાર. નવું વર્ષ ખુશી અને નવી સિદ્ધિઓથી ભરેલું રહે.', 'નવા વર્ષની દરેક ઈંટ ખુશી, આરોગ્ય અને સફળતાથી મુકાય.', 'તમારી મહેનત અમને સૌને પ્રેરણા આપે છે. જન્મદિવસ ખૂબ ખૂબ મુબારક!', 'આજનો દિવસ તમારા નામે! ઘણું હાસ્ય, સારું આરોગ્ય અને લાંબા આયુષ્યની શુભેચ્છા.'],
};

class PosterPage extends StatefulWidget { final Map<String, dynamic> p; const PosterPage({super.key, required this.p}); @override State<PosterPage> createState() => _PosterPageState(); }
class _PosterPageState extends State<PosterPage> {
  final _key = GlobalKey(); int style = 0, msg = 0; late String lang = L.lang.value; bool busy = false;

  Future<void> _save() async {
    setState(() => busy = true);
    try {
      final b = _key.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final img = await b.toImage(pixelRatio: 3);
      final bytes = (await img.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
      final dir = await getTemporaryDirectory();
      final f = File('${dir.path}/Birthday-${'${widget.p['name']}'.replaceAll(RegExp(r'[^\w]+'), '-')}.png');
      await f.writeAsBytes(bytes);
      await OpenFilex.open(f.path, type: 'image/png');
    } catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    if (mounted) setState(() => busy = false);
  }

  @override Widget build(BuildContext c) {
    final s = _styles[style]; final p = widget.p;
    final poster = AspectRatio(aspectRatio: 1080 / 1350, child: Container(
      decoration: BoxDecoration(gradient: LinearGradient(colors: s.bg, begin: Alignment.topLeft, end: Alignment.bottomRight)),
      child: Column(children: [
        const SizedBox(height: 10),
        const Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text('  🎈🎈', style: TextStyle(fontSize: 34)), Text('🎊', style: TextStyle(fontSize: 28)), Text('🎈🎈  ', style: TextStyle(fontSize: 34))]),
        CircleAvatar(radius: 66, backgroundColor: s.accent, child: CircleAvatar(radius: 62, backgroundColor: Colors.white, child: CircleAvatar(radius: 58, backgroundColor: Brand.orange,
          backgroundImage: p['photo_file_id'] != null ? NetworkImage(Api.I.fileUrl('${p['photo_file_id']}')) : null,
          child: p['photo_file_id'] == null ? Text('${p['name']}'.trim()[0].toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 48, fontWeight: FontWeight.w900)) : null))),
        const SizedBox(height: 10),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: FittedBox(child: Text(_title[lang]!, style: TextStyle(color: s.accent, fontSize: 30, fontWeight: FontWeight.w900)))),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: FittedBox(child: Text('${p['name']}', style: TextStyle(color: s.ink, fontSize: 24, fontWeight: FontWeight.w900)))),
        if (p['designation'] != null) Text('${p['designation']}', style: TextStyle(color: s.ink.withValues(alpha: 0.85), fontSize: 13, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 26), child: Text(_msgs[lang]![msg], textAlign: TextAlign.center, style: TextStyle(color: s.ink, fontSize: 12.5, height: 1.4))),
        const Spacer(),
        const Text('🎁 🎂 🎁', style: TextStyle(fontSize: 34)),
        const SizedBox(height: 6),
        Container(color: Colors.white.withValues(alpha: 0.95), padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), child: Row(children: [
          Image.asset('assets/logo.png', width: 34, height: 34), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(Brand.company, style: const TextStyle(color: Brand.navy, fontWeight: FontWeight.w900, fontSize: 14)),
            Text(Brand.tagline, style: const TextStyle(color: Brand.orange, fontWeight: FontWeight.w600, fontSize: 9.5)),
          ])),
        ])),
      ])));
    return Scaffold(appBar: AppBar(title: Text(L.t('Birthday poster'))), body: ListView(padding: const EdgeInsets.all(14), children: [Constrained(child: Column(children: [
      ClipRRect(borderRadius: BorderRadius.circular(14), child: RepaintBoundary(key: _key, child: poster)),
      const SizedBox(height: 12),
      Wrap(spacing: 6, children: [for (final l in ['en', 'hi', 'gu']) ChoiceChip(label: Text(L.names[l]!), selected: lang == l, onSelected: (_) => setState(() => lang = l))]),
      Wrap(spacing: 6, children: [for (var i = 0; i < 5; i++) ChoiceChip(label: Text('${L.t('Design')} ${i + 1}'), selected: style == i, onSelected: (_) => setState(() => style = i))]),
      Wrap(spacing: 6, children: [for (var i = 0; i < 5; i++) ChoiceChip(label: Text('${L.t('Message')} ${i + 1}'), selected: msg == i, onSelected: (_) => setState(() => msg = i))]),
      const SizedBox(height: 10),
      FilledButton.icon(onPressed: busy ? null : _save, icon: const Icon(Icons.share), label: Text(L.t('Save & share'))),
      const SizedBox(height: 6),
      Text(L.t('The poster opens in your gallery – share it from there.'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: Colors.grey)),
    ]))]));
  }
}
