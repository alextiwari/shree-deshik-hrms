import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'insurance.dart';
import 'tasks.dart';
import 'owner.dart';
import 'admin.dart';
import 'mydetails.dart';
import '../core/lang.dart';
import '../core/voice.dart';

/// (90) Voice assistant "Shree": press the button, speak (Hindi / English), Shree answers in voice and text —
/// always with the asking person's own rights.
final _stt = SpeechToText(); bool _ready = false; final _tts = FlutterTts(); bool _ttsReady = false;
// speech_to_text keeps the callbacks of its first initialize(): route them to whoever is listening now (the chat or "Hello Shree").
void Function(String)? _statusSink; void Function()? _errorSink;
Future<bool> _sttInit() async { if (!_ready) _ready = await _stt.initialize(onStatus: (s) => _statusSink?.call(s), onError: (_) => _errorSink?.call()); return _ready; }
bool _chatOpen = false;

Future<void> openShree(BuildContext context, {void Function(int, [String?])? goTab, bool autoListen = false}) async { if (_chatOpen) return; _chatOpen = true; HelloShree.hold();
  try { await showModalBottomSheet(context: context, isScrollControlled: true, useSafeArea: true,
    builder: (_) => FractionallySizedBox(heightFactor: .86, child: ShreeChat(goTab: goTab, autoListen: autoListen))); } finally { _chatOpen = false; HelloShree.resume(); } }

class ShreeButton extends StatelessWidget {
  final void Function(int, [String?])? goTab; const ShreeButton({super.key, this.goTab});
  @override Widget build(BuildContext c) => FloatingActionButton.extended(heroTag: 'shree', backgroundColor: Brand.navy, foregroundColor: Colors.white, onPressed: () => openShree(c, goTab: goTab),
    icon: const Icon(Icons.graphic_eq), label: const Text('Shree', style: TextStyle(fontWeight: FontWeight.w800)));
}

/// "Hello Shree": while the app is open and this is switched on, Shree listens for "Hello Shree" / "हेलो श्री" and then for the question.
/// Off by default (uses the mic and some battery). Turned on / off by long-pressing the श्री button or in Me → Shree's voice.
class HelloShree {
  static final on = ValueNotifier<bool>(false); static final hearing = ValueNotifier<bool>(false);
  static BuildContext? _ctx; static void Function(int, [String?])? _goTab; static bool _held = false, _bg = false, _loaded = false;
  static const _store = FlutterSecureStorage();
  static final _wake = RegExp(r'(hello|helo|hallo|hey|hi|हेलो|हैलो|हलो|हाय)\s*(shree|shri|sri|shiri|shree ji|श्री|शरी|श्रि)', caseSensitive: false);
  static Future<void> init(BuildContext ctx, void Function(int, [String?])? goTab) async { _ctx = ctx; _goTab = goTab; if (!_loaded) { _loaded = true; try { on.value = await _store.read(key: 'hello_shree') == '1'; } catch (_) {} } if (on.value) _loop(); }
  static Future<void> toggle() async { on.value = !on.value; try { await _store.write(key: 'hello_shree', value: on.value ? '1' : '0'); } catch (_) {} if (on.value) { _held = false; _loop(); } else { hearing.value = false; try { await _stt.stop(); } catch (_) {} } }
  static void hold() { _held = true; hearing.value = false; }
  static void resume() { _held = false; if (on.value) Future.delayed(const Duration(milliseconds: 600), _loop); }
  static void background(bool bg) { _bg = bg; if (bg) { hearing.value = false; try { _stt.stop(); } catch (_) {} } else if (on.value && !_held) Future.delayed(const Duration(milliseconds: 600), _loop); }
  static Future<void> _loop() async {
    if (!on.value || _held || _bg || _chatOpen || _stt.isListening) return;
    _statusSink = (s) { if (s == 'done' || s == 'notListening') { hearing.value = false; if (on.value && !_held && !_bg && !_chatOpen) Future.delayed(const Duration(milliseconds: 400), _loop); } };
    _errorSink = () { hearing.value = false; if (on.value && !_held && !_bg) Future.delayed(const Duration(seconds: 2), _loop); };
    if (!await _sttInit()) { on.value = false; return; }
    try { hearing.value = true;
      await _stt.listen(onResult: (r) { final w = r.recognizedWords; if (_wake.hasMatch(w)) { _stt.stop(); hearing.value = false; final ctx = _ctx; if (ctx != null && ctx.mounted) openShree(ctx, goTab: _goTab, autoListen: true); } },
        localeId: L.lang.value == 'en' ? 'en_IN' : 'hi_IN', listenFor: const Duration(seconds: 50), pauseFor: const Duration(seconds: 12),
        listenOptions: SpeechListenOptions(partialResults: true, listenMode: ListenMode.dictation, cancelOnError: false));
    } catch (_) { hearing.value = false; }
  }
}

/// The floating श्री button: drag it anywhere (it sticks to the nearest side), tap to talk, long-press to switch "Hello Shree" on / off.
class ShreeBubble extends StatefulWidget { final void Function(int, [String?])? goTab; const ShreeBubble({super.key, this.goTab}); @override State<ShreeBubble> createState() => _BubbleState(); }
class _BubbleState extends State<ShreeBubble> with SingleTickerProviderStateMixin {
  static const _store = FlutterSecureStorage(); Offset? pos; bool tucked = false; late final AnimationController pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400))..repeat(reverse: true);
  @override void initState() { super.initState(); _store.read(key: 'shree_pos').then((v) { if (v != null && mounted) { final p = v.split(','); setState(() { pos = Offset(double.tryParse(p[0]) ?? 0, double.tryParse(p[1]) ?? 0); tucked = p.length > 2 && p[2] == 't'; }); } }).catchError((_) {});
    WidgetsBinding.instance.addPostFrameCallback((_) { if (mounted) HelloShree.init(context, widget.goTab); }); }
  @override void dispose() { pulse.dispose(); super.dispose(); }
  @override Widget build(BuildContext c) => LayoutBuilder(builder: (c, box) {
    const s = 48.0; final w = box.maxWidth, h = box.maxHeight; final p = pos ?? Offset(w - s - 14, h - s - 96);
    final y = p.dy.clamp(40.0, h - s - 84); final left = p.dx + s / 2 < w / 2;
    // pushed past the screen edge → it hides in the side (only a small part stays visible); tap it to bring it back
    final x = tucked ? (left ? -s * .55 : w - s * .45) : p.dx.clamp(6.0, w - s - 6);
    return Stack(children: [Positioned(left: x, top: y, child: Opacity(opacity: tucked ? .8 : 1, child: GestureDetector(
      onPanUpdate: (d) => setState(() { if (tucked) { tucked = false; } pos = Offset((pos ?? p).dx + d.delta.dx, y + d.delta.dy); }),
      onPanEnd: (_) { final raw = (pos ?? p).dx; final t = raw < -s * .3 || raw > w - s * .7; final nx = raw + s / 2 < w / 2 ? 8.0 : w - s - 8;
        setState(() { tucked = t; pos = Offset(nx, y); }); _store.write(key: 'shree_pos', value: '$nx,$y${t ? ',t' : ''}').catchError((_) {});
        if (t && c.mounted) toast(c, L.t('श्री साइड में छुप गई – वापस लाने के लिए उस पर tap करें')); },
      onTap: () { if (tucked) { setState(() => tucked = false); _store.write(key: 'shree_pos', value: '${(pos ?? p).dx},$y').catchError((_) {}); return; } openShree(c, goTab: widget.goTab); },
      onLongPress: () async { await HelloShree.toggle(); if (c.mounted) toast(c, HelloShree.on.value ? L.t('"Hello Shree" चालू – अब "Hello Shree" बोलिए') : L.t('"Hello Shree" बंद')); },
      child: ValueListenableBuilder<bool>(valueListenable: HelloShree.on, builder: (_, on, __) => ValueListenableBuilder<bool>(valueListenable: HelloShree.hearing, builder: (_, hear, __) => AnimatedBuilder(animation: pulse, builder: (_, __) {
        final k = hear ? pulse.value : 0.0;
        return Container(width: s, height: s, decoration: BoxDecoration(shape: BoxShape.circle, gradient: const RadialGradient(center: Alignment(-.35, -.45), colors: [Color(0xFFFFF4E8), Color(0xFFFFD9B5), Color(0xFFFFB27A)], stops: [0, .55, 1]),
            border: Border.all(color: Colors.white, width: 1.5), boxShadow: [BoxShadow(color: const Color(0xFFE06A37).withValues(alpha: .22 + .2 * k), blurRadius: 8 + 10 * k, spreadRadius: 4 * k)]),
          child: Stack(alignment: Alignment.center, children: [const Text('श्री', style: TextStyle(color: Color(0xFFC2541F), fontSize: 18, fontWeight: FontWeight.w900, height: 1.1)),
            if (on) Positioned(right: 2, top: 2, child: Container(width: 10, height: 10, decoration: BoxDecoration(color: hear ? const Color(0xFF2FBF71) : Colors.blueGrey, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 2))))])); }))))))]);
  });
}

class ShreeChat extends StatefulWidget { final void Function(int, [String?])? goTab; final bool autoListen; const ShreeChat({super.key, this.goTab, this.autoListen = false}); @override State<ShreeChat> createState() => _ShreeState(); }
class _ShreeState extends State<ShreeChat> {
  final List<Map<String, dynamic>> msgs = []; final input = TextEditingController(); final scroll = ScrollController();
  bool listening = false, thinking = false, speak = true; String partial = '';
  static const examplesEn = ['Leave from tomorrow for 2 days', 'I will be 1 hour late today', 'Whose birthday is today?', 'Hindi mein baat karo', 'How many present today?', 'Who is at Ayodhya?', 'My tasks', 'My leave balance', "Today's meetings", 'Cement stock at Sanjan'];
  static const examples = ['कल से 2 दिन की छुट्टी चाहिए', 'आज 1 घंटा late आऊँगा', 'मेरी छुट्टी कितनी बची है?', 'आज किसका birthday है?', 'मेरे task बताओ', 'English में बात करो'];

  @override void initState() { super.initState(); _initTts(); msgs.add({'me': false, 'text': L.t(widget.autoListen ? 'जी, बोलिए… 🎧' : 'नमस्ते! मैं Shree हूँ 🙏 Mic दबाकर बोलिए या लिखिए।')});
    // festive greeting on top (Christmas, Diwali, Eid …) when today is in a festival season
    if (!widget.autoListen) Api.I.get('/festivals/today').then((f) { final se = f is Map ? f['season'] : null; if (se is Map && mounted) setState(() => msgs.insert(0, {'me': false, 'text': '${se[L.lang.value == 'en' ? 'en' : L.lang.value == 'gu' ? 'gu' : 'hi'] ?? ''}'})); }).catchError((_) {});
    if (widget.autoListen) Future.delayed(const Duration(milliseconds: 350), () async { if (!mounted) return; await _initTts(); try { await _tts.awaitSpeakCompletion(true); await _tts.speak(L.lang.value == 'en' ? 'Yes, please tell me.' : 'जी, बोलिए'); await _tts.awaitSpeakCompletion(false); } catch (_) {} if (mounted) listen(); }); }
  @override void dispose() { _stt.cancel(); _tts.stop(); super.dispose(); }
  String? _ttsLang;
  Future<void> _initTts() async {
    final l = L.lang.value; if (_ttsReady && _ttsLang == l) return;
    try { await ShreeVoice.apply(_tts); _ttsReady = true; _ttsLang = l; } catch (_) {}
  }
  void _down() => WidgetsBinding.instance.addPostFrameCallback((_) { if (scroll.hasClients) scroll.animateTo(scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut); });

  Future<void> listen() async {
    if (listening) { await _stt.stop(); return; }
    await _tts.stop();
    try {
      HelloShree.hold(); await _stt.stop();
      _statusSink = (s) { if (s == 'done' || s == 'notListening') { if (mounted && listening) { setState(() => listening = false); if (partial.trim().isNotEmpty) { final q = partial; partial = ''; send(q); } } } };
      _errorSink = () { if (mounted) setState(() => listening = false); };
      await _sttInit();
      if (!_ready) { if (mounted) toast(context, L.t('Microphone की permission दें'), error: true); return; }
      setState(() { listening = true; partial = ''; });
      await _stt.listen(onResult: (r) { if (mounted) setState(() => partial = r.recognizedWords); }, localeId: L.lang.value == 'en' ? 'en_IN' : 'hi_IN', listenFor: const Duration(seconds: 20), pauseFor: const Duration(seconds: 3),
        listenOptions: SpeechListenOptions(partialResults: true, listenMode: ListenMode.confirmation, cancelOnError: true));
    } catch (e) { if (mounted) { setState(() => listening = false); toast(context, '$e', error: true); } }
  }

  static final _yes = RegExp(r'^(haan|ha|haa|han|hanji|haanji|ji haan|yes|yeah|ok|okay|theek hai|thik hai|bhej do|bhejo|send|send it|kar do|karo|confirm|हाँ|हां|हा|जी हाँ|ठीक है|भेज दो|भेजो|कर दो)[\s!.।]*$', caseSensitive: false);
  static final _no = RegExp(r'^(nahi|nahin|na|no|cancel|rehne do|mat bhejo|ruko|नहीं|ना|रहने दो|मत भेजो|रुको)[\s!.।]*$', caseSensitive: false);
  int? conv;
  void _cancelOnServer(Map m) { final id = (m['confirm'] as Map?)?['action_id']; if (id != null) Api.I.post('/assistant/actions/$id/cancel', {}).catchError((_) => null); }
  Map? get _pending { for (final m in msgs.reversed) { if (m['me'] == true) continue; return m['confirm'] != null && m['done'] == null ? m : null; } return null; }

  Future<void> send(String q) async {
    if (q.trim().isEmpty) return;
    final p = _pending;
    if (p != null && _yes.hasMatch(q.trim())) { setState(() { msgs.add({'me': true, 'text': q.trim()}); input.clear(); }); await _confirm(p); return; }
    if (p != null && _no.hasMatch(q.trim())) { _cancelOnServer(p); setState(() { msgs.add({'me': true, 'text': q.trim()}); input.clear(); p['done'] = 'cancel'; msgs.add({'me': false, 'text': L.t('ठीक है, नहीं भेजा।')}); }); _down(); _say(L.t('ठीक है, नहीं भेजा।')); return; }
    setState(() { msgs.add({'me': true, 'text': q.trim()}); thinking = true; input.clear(); }); _down();
    try {
      final r = Map<String, dynamic>.from(await Api.I.post('/assistant/ask', {'text': q.trim(), 'lang': L.lang.value, 'save': true, if (conv != null) 'conversation_id': conv}));
      if (r['conversation_id'] != null) conv = r['conversation_id'] as int;
      final a = r['action'];
      if (a is Map && a['type'] == 'set_lang') { await L.set('${a['lang']}'); await _initTts(); }
      if (!mounted) return; setState(() { msgs.add({'me': false, 'text': r['reply'], 'action': a is Map && a['type'] != 'set_lang' ? a : null, 'confirm': r['confirm']}); thinking = false; }); _down();
      _say('${r['reply']}');
    } catch (e) { if (mounted) setState(() { msgs.add({'me': false, 'text': '${L.t('माफ़ कीजिए, अभी server से जवाब नहीं मिला')}: $e'}); thinking = false; }); }
  }
  Future<void> _say(String t) async { if (!speak) return; try { await _initTts(); await _tts.speak(ShreeVoice.natural(t)); } catch (_) {} }

  /// "Yes" → Shree sends exactly what she showed, with the person's own login (all normal rules apply).
  Future<void> _confirm(Map m) async {
    final c = Map<String, dynamic>.from(m['confirm']); setState(() { m['done'] = 'sending'; thinking = true; }); _down();
    try {
      final path = '${c['path']}'; final body = Map<String, dynamic>.from(c['body'] ?? {});
      dynamic r;
      if (c['action_id'] != null) {   // central approval: the server checks the person and rights again and does it once
        final x = Map<String, dynamic>.from(await Api.I.post('/assistant/actions/${c['action_id']}/approve', {}));
        if (x['ok'] != true) throw '${x['error'] ?? L.t('नहीं हो पाया')}';
        r = x['result'];
      } else { r = c['method'] == 'PATCH' ? await Api.I.patch(path, body) : await Api.I.post(path, body); }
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
      page = {'tasks': const TasksPage(), 'meetings': const MeetingsPage(), 'approvals': const ApprovalsPage(), 'insurance': const MyInsurancePage(), 'gps': const LivePage()}[pg];
    }
    if (page != null) Navigator.push(context, MaterialPageRoute(builder: (_) => page!));
  }

  /// Saved chats (only mine): open one to continue, or delete it.
  Future<void> _history() async {
    List rows = []; try { rows = List.from(await Api.I.get('/assistant/conversations')); } catch (_) {}
    if (!mounted) return;
    await showModalBottomSheet(context: context, isScrollControlled: true, builder: (sc) => StatefulBuilder(builder: (sc, set) => SafeArea(child: SizedBox(height: MediaQuery.of(sc).size.height * .6, child: Column(children: [
      Padding(padding: const EdgeInsets.all(14), child: Text(L.t('Old chats'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
      if (rows.isEmpty) Padding(padding: const EdgeInsets.all(20), child: Text(L.t('Nothing pending'))),
      Expanded(child: ListView(children: [for (final r in rows) ListTile(title: Text('${r['title']}', maxLines: 1, overflow: TextOverflow.ellipsis), subtitle: Text('${r['last'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis),
        onTap: () async { try { final d = Map<String, dynamic>.from(await Api.I.get('/assistant/conversations/${r['id']}'));
          if (!mounted) return; setState(() { conv = r['id'] as int; msgs..clear()..addAll([for (final m in (d['messages'] as List)) {'me': m['role'] == 'user', 'text': m['text'], if ((m['meta'] as Map?)?['action_id'] != null) 'done': 'old'}]); }); } catch (_) {}
          if (sc.mounted) Navigator.pop(sc); _down(); },
        trailing: IconButton(icon: const Icon(Icons.delete_outline), onPressed: () async { try { await Api.I.delete('/assistant/conversations/${r['id']}'); } catch (_) {} set(() => rows.remove(r)); }))])),
    ])))));
  }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c);
    return Column(children: [
      Container(padding: const EdgeInsets.fromLTRB(16, 14, 8, 10), decoration: const BoxDecoration(gradient: LinearGradient(colors: [Brand.navy, Brand.navy3]), borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
        child: Row(children: [const CircleAvatar(backgroundColor: Brand.orange, child: Icon(Icons.graphic_eq, color: Colors.white)), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Shree', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800)), Text(L.t('आपकी assistant'), style: TextStyle(color: Colors.white70, fontSize: 12))])),
          IconButton(tooltip: speak ? L.t('आवाज़ बंद') : L.t('आवाज़ चालू'), icon: Icon(speak ? Icons.volume_up : Icons.volume_off, color: Colors.white), onPressed: () { setState(() => speak = !speak); if (!speak) _tts.stop(); }),
          IconButton(tooltip: L.t('Old chats'), icon: const Icon(Icons.history, color: Colors.white), onPressed: _history),
          IconButton(tooltip: L.t('New chat'), icon: const Icon(Icons.add_comment_outlined, color: Colors.white), onPressed: () => setState(() { conv = null; msgs..clear()..add({'me': false, 'text': L.t('नमस्ते! मैं Shree हूँ 🙏 Mic दबाकर बोलिए या लिखिए।')}); })),
          IconButton(icon: const Icon(Icons.close, color: Colors.white), onPressed: () => Navigator.pop(c))])),
      Expanded(child: ListView(controller: scroll, padding: const EdgeInsets.all(12), children: [
        for (final m in msgs) Align(alignment: m['me'] == true ? Alignment.centerRight : Alignment.centerLeft, child: Container(
          constraints: BoxConstraints(maxWidth: MediaQuery.of(c).size.width * .8), margin: const EdgeInsets.symmetric(vertical: 4), padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: m['me'] == true ? Brand.orange : t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(16)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${m['text']}', style: TextStyle(fontSize: 15.5, color: m['me'] == true ? Colors.white : null)),
            if (m['confirm'] != null && m['done'] == null) Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 6, runSpacing: 6, children: [
              FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: Brand.ok, minimumSize: const Size(0, 38)), onPressed: () => _confirm(m), icon: const Icon(Icons.check, size: 18), label: Text(L.t('हाँ, भेज दो'))),
              if ((m['confirm'] as Map)['open'] != null) OutlinedButton.icon(style: OutlinedButton.styleFrom(minimumSize: const Size(0, 38)), onPressed: () => _act({'type': 'open', 'page': (m['confirm'] as Map)['open']}), icon: const Icon(Icons.edit, size: 18), label: Text(L.t('बदलो'))),
              TextButton(style: TextButton.styleFrom(minimumSize: const Size(0, 38)), onPressed: () { _cancelOnServer(m); setState(() { m['done'] = 'cancel'; msgs.add({'me': false, 'text': L.t('ठीक है, नहीं भेजा।')}); }); }, child: Text(L.t('रहने दो'))),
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
