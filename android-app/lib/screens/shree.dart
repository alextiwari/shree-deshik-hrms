import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'tasks.dart';
import 'owner.dart';
import 'admin.dart';
import 'mydetails.dart';
import '../core/lang.dart';

/// (90) Voice assistant "Shree": press the button, speak (Hindi / English), Shree answers in voice and text —
/// always with the asking person's own rights.
final _stt = SpeechToText(); bool _ready = false; final _tts = FlutterTts(); bool _ttsReady = false;

Future<void> openShree(BuildContext context, {void Function(int, [String?])? goTab}) => showModalBottomSheet(context: context, isScrollControlled: true, useSafeArea: true,
  builder: (_) => FractionallySizedBox(heightFactor: .86, child: ShreeChat(goTab: goTab)));

class ShreeButton extends StatelessWidget {
  final void Function(int, [String?])? goTab; const ShreeButton({super.key, this.goTab});
  @override Widget build(BuildContext c) => FloatingActionButton.extended(heroTag: 'shree', backgroundColor: Brand.navy, foregroundColor: Colors.white, onPressed: () => openShree(c, goTab: goTab),
    icon: const Icon(Icons.graphic_eq), label: const Text('Shree', style: TextStyle(fontWeight: FontWeight.w800)));
}

class ShreeChat extends StatefulWidget { final void Function(int, [String?])? goTab; const ShreeChat({super.key, this.goTab}); @override State<ShreeChat> createState() => _ShreeState(); }
class _ShreeState extends State<ShreeChat> {
  final List<Map<String, dynamic>> msgs = []; final input = TextEditingController(); final scroll = ScrollController();
  bool listening = false, thinking = false, speak = true; String partial = '';
  static const examplesEn = ['Leave from tomorrow for 2 days', 'I will be 1 hour late today', 'Whose birthday is today?', 'Hindi mein baat karo', 'How many present today?', 'Who is at Ayodhya?', 'My tasks', 'My leave balance', "Today's meetings", 'Cement stock at Sanjan'];
  static const examples = ['कल से 2 दिन की छुट्टी चाहिए', 'आज 1 घंटा late आऊँगा', 'मेरी छुट्टी कितनी बची है?', 'आज किसका birthday है?', 'मेरे task बताओ', 'English में बात करो'];

  @override void initState() { super.initState(); _initTts(); msgs.add({'me': false, 'text': L.t('नमस्ते! मैं Shree हूँ 🙏 Mic दबाकर बोलिए या लिखिए।')}); }
  @override void dispose() { _stt.cancel(); _tts.stop(); super.dispose(); }
  String? _ttsLang;
  Future<void> _initTts() async {
    final l = L.lang.value; if (_ttsReady && _ttsLang == l) return;
    final loc = l == 'en' ? 'en-IN' : l == 'gu' ? 'gu-IN' : 'hi-IN';
    try { await _tts.setLanguage(loc); await _tts.setSpeechRate(0.48); await _tts.setPitch(1.08);
      final voices = await _tts.getVoices; if (voices is List) { final f = voices.cast<dynamic>().firstWhere((v) => '${v['locale']}'.startsWith(loc.substring(0, 2)) && '${v['name']}'.toLowerCase().contains('female'), orElse: () => null); if (f != null) await _tts.setVoice({'name': '${f['name']}', 'locale': '${f['locale']}'}); }
      _ttsReady = true; _ttsLang = l; } catch (_) {}
  }
  void _down() => WidgetsBinding.instance.addPostFrameCallback((_) { if (scroll.hasClients) scroll.animateTo(scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut); });

  Future<void> listen() async {
    if (listening) { await _stt.stop(); return; }
    await _tts.stop();
    try {
      if (!_ready) _ready = await _stt.initialize(onStatus: (s) { if (s == 'done' || s == 'notListening') { if (mounted && listening) { setState(() => listening = false); if (partial.trim().isNotEmpty) { final q = partial; partial = ''; send(q); } } } }, onError: (_) { if (mounted) setState(() => listening = false); });
      if (!_ready) { if (mounted) toast(context, L.t('Microphone की permission दें'), error: true); return; }
      setState(() { listening = true; partial = ''; });
      await _stt.listen(onResult: (r) { if (mounted) setState(() => partial = r.recognizedWords); }, localeId: L.lang.value == 'en' ? 'en_IN' : 'hi_IN', listenFor: const Duration(seconds: 20), pauseFor: const Duration(seconds: 3),
        listenOptions: SpeechListenOptions(partialResults: true, listenMode: ListenMode.confirmation, cancelOnError: true));
    } catch (e) { if (mounted) { setState(() => listening = false); toast(context, '$e', error: true); } }
  }

  static final _yes = RegExp(r'^(haan|ha|haa|han|hanji|haanji|ji haan|yes|yeah|ok|okay|theek hai|thik hai|bhej do|bhejo|send|send it|kar do|karo|confirm|हाँ|हां|हा|जी हाँ|ठीक है|भेज दो|भेजो|कर दो)[\s!.।]*$', caseSensitive: false);
  static final _no = RegExp(r'^(nahi|nahin|na|no|cancel|rehne do|mat bhejo|ruko|नहीं|ना|रहने दो|मत भेजो|रुको)[\s!.।]*$', caseSensitive: false);
  Map? get _pending { for (final m in msgs.reversed) { if (m['me'] == true) continue; return m['confirm'] != null && m['done'] == null ? m : null; } return null; }

  Future<void> send(String q) async {
    if (q.trim().isEmpty) return;
    final p = _pending;
    if (p != null && _yes.hasMatch(q.trim())) { setState(() { msgs.add({'me': true, 'text': q.trim()}); input.clear(); }); await _confirm(p); return; }
    if (p != null && _no.hasMatch(q.trim())) { setState(() { msgs.add({'me': true, 'text': q.trim()}); input.clear(); p['done'] = 'cancel'; msgs.add({'me': false, 'text': L.t('ठीक है, नहीं भेजा।')}); }); _down(); _say(L.t('ठीक है, नहीं भेजा।')); return; }
    setState(() { msgs.add({'me': true, 'text': q.trim()}); thinking = true; input.clear(); }); _down();
    try {
      final r = Map<String, dynamic>.from(await Api.I.post('/assistant/ask', {'text': q.trim(), 'lang': L.lang.value}));
      final a = r['action'];
      if (a is Map && a['type'] == 'set_lang') { await L.set('${a['lang']}'); await _initTts(); }
      if (!mounted) return; setState(() { msgs.add({'me': false, 'text': r['reply'], 'action': a is Map && a['type'] != 'set_lang' ? a : null, 'confirm': r['confirm']}); thinking = false; }); _down();
      _say('${r['reply']}');
    } catch (e) { if (mounted) setState(() { msgs.add({'me': false, 'text': '${L.t('माफ़ कीजिए, अभी server से जवाब नहीं मिला')}: $e'}); thinking = false; }); }
  }
  Future<void> _say(String t) async { if (!speak) return; try { await _initTts(); await _tts.speak(t.replaceAll(RegExp(r'[✓✅❌⏳👤👍🙏⛔🎂🎉📝📅💬📊🚫💰📦🏗️⚠️*]'), '').replaceAll(RegExp(r'\s+'), ' ')); } catch (_) {} }

  /// "Yes" → Shree sends exactly what she showed, with the person's own login (all normal rules apply).
  Future<void> _confirm(Map m) async {
    final c = Map<String, dynamic>.from(m['confirm']); setState(() { m['done'] = 'sending'; thinking = true; }); _down();
    try {
      final path = '${c['path']}'; final body = Map<String, dynamic>.from(c['body'] ?? {});
      final r = c['method'] == 'PATCH' ? await Api.I.patch(path, body) : await Api.I.post(path, body);
      final no = r is Map ? (r['request_no'] ?? r['req_no'] ?? r['request']?['request_no']) : null;
      final txt = '${c['success']}${no != null ? ' ($no)' : ''}';
      if (!mounted) return; setState(() { m['done'] = 'ok'; thinking = false; msgs.add({'me': false, 'text': txt, 'action': c['open'] != null ? {'type': 'open', 'page': c['open']} : null}); }); _down(); _say(txt);
    } catch (e) {
      if (!mounted) return; final err = e.toString();
      setState(() { m['done'] = null; thinking = false; msgs.add({'me': false, 'text': '⚠️ $err', 'action': c['open'] != null ? {'type': 'open', 'page': c['open']} : null}); }); _down(); _say(err);
    }
  }

  void _act(Map a) {
    Widget? page; final pg = '${a['page'] ?? ''}';
    if (a['type'] == 'task' && a['id'] != null) page = TaskDetailPage(id: a['id'] as int);
    if (a['type'] == 'meeting') page = const MeetingsPage();
    if (a['type'] == 'go') { Navigator.pop(context); widget.goTab?.call((a['tab'] ?? 0) as int); return; }
    if (a['type'] == 'open') {
      const tabs = {'leave': [2, null], 'expenses': [3, null], 'payslip': [3, 'payslips'], 'profile': [4, 'profile'], 'settings': [4, null]};
      if (tabs.containsKey(pg) && widget.goTab != null) { final t = tabs[pg]!; Navigator.pop(context); widget.goTab!(t[0] as int, t[1] as String?); return; }
      page = {'tasks': const TasksPage(), 'meetings': const MeetingsPage(), 'approvals': const ApprovalsPage(), 'insurance': const MyFamilyPage(), 'gps': const LivePage()}[pg];
    }
    if (page != null) Navigator.push(context, MaterialPageRoute(builder: (_) => page!));
  }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c);
    return Column(children: [
      Container(padding: const EdgeInsets.fromLTRB(16, 14, 8, 10), decoration: const BoxDecoration(gradient: LinearGradient(colors: [Brand.navy, Brand.navy3]), borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
        child: Row(children: [const CircleAvatar(backgroundColor: Brand.orange, child: Icon(Icons.graphic_eq, color: Colors.white)), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Shree', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800)), Text(L.t('आपकी assistant'), style: TextStyle(color: Colors.white70, fontSize: 12))])),
          IconButton(tooltip: speak ? L.t('आवाज़ बंद') : L.t('आवाज़ चालू'), icon: Icon(speak ? Icons.volume_up : Icons.volume_off, color: Colors.white), onPressed: () { setState(() => speak = !speak); if (!speak) _tts.stop(); }),
          IconButton(icon: const Icon(Icons.close, color: Colors.white), onPressed: () => Navigator.pop(c))])),
      Expanded(child: ListView(controller: scroll, padding: const EdgeInsets.all(12), children: [
        for (final m in msgs) Align(alignment: m['me'] == true ? Alignment.centerRight : Alignment.centerLeft, child: Container(
          constraints: BoxConstraints(maxWidth: MediaQuery.of(c).size.width * .8), margin: const EdgeInsets.symmetric(vertical: 4), padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: m['me'] == true ? Brand.orange : t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(16)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${m['text']}', style: TextStyle(fontSize: 15.5, color: m['me'] == true ? Colors.white : null)),
            if (m['confirm'] != null && m['done'] == null) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 6, runSpacing: 6, children: [
              FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.ok, minimumSize: const Size(0, 38)), onPressed: () => _confirm(m), icon: const Icon(Icons.check, size: 18), label: Text(L.t('हाँ, भेज दो'))),
              if ((m['confirm'] as Map)['open'] != null) OutlinedButton.icon(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 38)), onPressed: () => _act({'type': 'open', 'page': (m['confirm'] as Map)['open']}), icon: const Icon(Icons.edit, size: 18), label: Text(L.t('बदलो'))),
              TextButton(style: TextButton.styleFrom(minimumSize: const Size(0, 38)), onPressed: () => setState(() { m['done'] = 'cancel'; msgs.add({'me': false, 'text': L.t('ठीक है, नहीं भेजा।')}); }), child: Text(L.t('रहने दो'))),
            ])),
            if (m['done'] == 'ok') Padding(padding: const EdgeInsets.only(top: 4), child: Text('✓ ${L.t('भेज दिया')}', style: const TextStyle(color: Brand.ok, fontWeight: FontWeight.w700))),
            if (m['action'] is Map && (m['action'] as Map)['type'] != null) TextButton(onPressed: () => _act(m['action'] as Map), child: Text(L.t('खोलें →')))]))),
        if (thinking) Align(alignment: Alignment.centerLeft, child: Padding(padding: EdgeInsets.all(8), child: Text(L.t('Shree सोच रही है…'), style: TextStyle(fontStyle: FontStyle.italic)))),
        if (listening) Align(alignment: Alignment.centerRight, child: Padding(padding: const EdgeInsets.all(8), child: Text(partial.isEmpty ? L.t('सुन रही हूँ…') : partial, style: const TextStyle(color: Brand.orange, fontWeight: FontWeight.w700)))),
        if (msgs.length <= 1) Padding(padding: const EdgeInsets.only(top: 12), child: Wrap(spacing: 6, runSpacing: 6, children: [for (final e in (L.lang.value == 'en' ? examplesEn : examples)) ActionChip(label: Text(e), onPressed: () => send(e))])),
      ])),
      SafeArea(top: false, child: Padding(padding: EdgeInsets.fromLTRB(10, 6, 10, MediaQuery.of(c).viewInsets.bottom + 8), child: Row(children: [
        Expanded(child: TextField(controller: input, textInputAction: TextInputAction.send, onSubmitted: send, decoration: InputDecoration(hintText: L.t('लिखें…'), isDense: true))),
        const SizedBox(width: 6),
        IconButton(icon: const Icon(Icons.send, color: Brand.blue), onPressed: () => send(input.text)),
        GestureDetector(onTap: listen, child: AnimatedContainer(duration: const Duration(milliseconds: 250), width: listening ? 64 : 56, height: listening ? 64 : 56,
          decoration: BoxDecoration(shape: BoxShape.circle, color: listening ? Brand.err : Brand.orange, boxShadow: [BoxShadow(color: Brand.orange.withValues(alpha: .4), blurRadius: listening ? 20 : 8)]),
          child: Icon(listening ? Icons.stop : Icons.mic, color: Colors.white, size: 30))),
      ]))),
    ]);
  }
}
