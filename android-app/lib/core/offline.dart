import 'dart:convert';
import 'dart:io';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';

/// (2) Offline punch: when there is no network the punch (time, location, selfie) is saved on the phone
/// and sent automatically when the network comes back — with the real punch time.
class OfflinePunch {
  static const _store = FlutterSecureStorage(); static const _key = 'offline_punches';
  static Future<List<Map<String, dynamic>>> pending() async { try { return List<Map<String, dynamic>>.from(jsonDecode(await _store.read(key: _key) ?? '[]')); } catch (_) { return []; } }
  static Future<void> save(String kind, Map<String, dynamic> body, String? selfiePath) async {
    final l = await pending(); l.add({'kind': kind, 'at': DateTime.now().toUtc().toIso8601String(), 'body': body, 'selfie': selfiePath});
    await _store.write(key: _key, value: jsonEncode(l));
  }
  /// Returns how many punches were sent. Old (previous day) punches are dropped with a message from the server.
  static Future<int> sync() async {
    final l = await pending(); if (l.isEmpty) return 0; var sent = 0; final keep = <Map<String, dynamic>>[];
    for (final p in l) {
      try {
        final body = Map<String, dynamic>.from(p['body'] ?? {});
        if (p['selfie'] != null && File(p['selfie']).existsSync()) body['selfie_file_id'] = (await Api.I.upload('/me/selfie', File(p['selfie'])))['id'];
        await Api.I.post(p['kind'] == 'in' ? '/me/attendance/punch-in' : '/me/attendance/punch-out', {...body, 'offline_at': p['at']});
        sent++;
      } on ApiException catch (_) { /* server refused (e.g. old or duplicate) – drop it */ }
      catch (_) { keep.add(p); }   // still offline
    }
    await _store.write(key: _key, value: jsonEncode(keep));
    return sent;
  }
}
