import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'lang.dart';

/// Shree greets the employee by name after punch in / punch out — words and voice follow the app language and the time of day.
class Greeter {
  static final _tts = FlutterTts();
  static String _part(DateTime t) => t.hour < 12 ? 'morning' : t.hour < 17 ? 'afternoon' : 'evening';

  static ({String title, String line, String speak}) text({required bool inn, required String name, int lateMinutes = 0, int workedMinutes = 0}) {
    final lang = L.lang.value; final p = _part(DateTime.now()); final n = name.trim().isEmpty ? '' : name.trim();
    final w = '${workedMinutes ~/ 60}:${(workedMinutes % 60).toString().padLeft(2, '0')}';
    if (lang == 'en') {
      final g = {'morning': 'Good morning', 'afternoon': 'Good afternoon', 'evening': 'Good evening'}[p]!;
      return inn
        ? (title: 'Welcome, $n ji', line: '$g! ${lateMinutes > 0 ? 'You are $lateMinutes min late today. ' : ''}Have a great day 🙏', speak: 'Welcome $n ji. $g! Have a great day.')
        : (title: 'Thank you, $n ji', line: 'You worked $w hours today. ${p == 'evening' ? 'Good evening' : 'Take care'} 🙏', speak: 'Thank you $n ji. Your attendance is complete. ${p == 'evening' ? 'Good evening' : 'Take care'}!');
    }
    if (lang == 'gu') {
      final g = {'morning': 'સુપ્રભાત', 'afternoon': 'શુભ બપોર', 'evening': 'શુભ સાંજ'}[p]!;
      return inn
        ? (title: 'સ્વાગત છે, $n જી', line: '$g! ${lateMinutes > 0 ? 'આજે તમે $lateMinutes મિનિટ મોડા છો. ' : ''}તમારો દિવસ શુભ રહે 🙏', speak: 'સ્વાગત છે $n જી. $g!')
        : (title: 'આભાર, $n જી', line: 'આજે તમે $w કલાક કામ કર્યું. $g 🙏', speak: 'આભાર $n જી. તમારી હાજરી પૂરી થઈ. $g!');
    }
    final g = {'morning': 'सुप्रभात', 'afternoon': 'शुभ दोपहर', 'evening': 'शुभ संध्या'}[p]!;
    return inn
      ? (title: 'स्वागत है, $n जी', line: '$g! ${lateMinutes > 0 ? 'आज आप $lateMinutes मिनट late हैं। ' : ''}आपका दिन शुभ हो 🙏', speak: 'स्वागत है $n जी। $g! आपका दिन शुभ हो।')
      : (title: 'धन्यवाद, $n जी', line: 'आज आपने $w घंटे काम किया। $g 🙏', speak: 'धन्यवाद $n जी। आपकी attendance पूरी हुई। $g!');
  }

  /// Big friendly card (closes by itself) + Shree's voice. Does not block the punch.
  static Future<void> show(BuildContext context, {required bool inn, required String name, int lateMinutes = 0, int workedMinutes = 0, Duration speakAfter = const Duration(milliseconds: 1500)}) async {
    final t = text(inn: inn, name: name, lateMinutes: lateMinutes, workedMinutes: workedMinutes);
    Timer(speakAfter, () async {
      try {
        final lang = L.lang.value; await _tts.setLanguage(lang == 'en' ? 'en-IN' : lang == 'gu' ? 'gu-IN' : 'hi-IN');
        await _tts.setSpeechRate(0.47); await _tts.setPitch(1.06); await _tts.speak(t.speak);
      } catch (_) {}
    });
    if (!context.mounted) return;
    final nav = Navigator.of(context); var open = true;
    Timer(const Duration(seconds: 4), () { if (open && nav.canPop()) nav.pop(); });
    await showDialog(context: context, barrierDismissible: true, builder: (c) => Dialog(clipBehavior: Clip.antiAlias, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)), child: Container(
      decoration: BoxDecoration(gradient: LinearGradient(colors: inn ? const [Color(0xFFE06A37), Color(0xFF9A3412)] : const [Color(0xFF1F3B73), Color(0xFF0F1E3D)], begin: Alignment.topLeft, end: Alignment.bottomRight)),
      padding: const EdgeInsets.fromLTRB(22, 26, 22, 22), child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text(inn ? (DateTime.now().hour < 17 ? '☀️' : '🌙') : '🙏', style: const TextStyle(fontSize: 48)), const SizedBox(height: 8),
        Text(t.title, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 23, fontWeight: FontWeight.w800)), const SizedBox(height: 8),
        Text(t.line, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 15.5, height: 1.4)),
      ]))));
    open = false;
  }
}
