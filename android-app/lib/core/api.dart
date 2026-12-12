import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'lang.dart';

/// Single API client for the employee app. Same backend + database as the Windows / web admin.
class Api {
  Api._();
  static final Api I = Api._();
  static const _store = FlutterSecureStorage();
  /// Set at build time: flutter build apk --dart-define=API_URL=https://hrms.yourcompany.com
  static const String defaultServer = String.fromEnvironment('API_URL', defaultValue: 'https://sdihrms.com');
  String server = defaultServer;
  String? token;
  /// Replaceable HTTP client (tests use a mock).
  http.Client client = http.Client();

  /// Random id created once per installation + phone model. Used for "one phone per employee", login history and
  /// to show Admin which app version each phone runs.
  String? installId; String? deviceName;
  static const int _build = int.fromEnvironment('APP_BUILD', defaultValue: 0);
  Future<void> load() async {
    server = await _store.read(key: 'server') ?? defaultServer;
    token = await _store.read(key: 'token');
    installId = await _store.read(key: 'install_id');
    if (installId == null) { final r = Random.secure(); installId = List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join(); await _store.write(key: 'install_id', value: installId); }
    try { if (Platform.isAndroid) { final a = await DeviceInfoPlugin().androidInfo; deviceName = '${a.manufacturer} ${a.model}'.trim(); } } catch (_) {}
  }
  Future<void> setServer(String s) async { server = s.replaceAll(RegExp(r'/$'), ''); await _store.write(key: 'server', value: server); }
  Future<void> setToken(String? t) async { token = t; if (t == null) { await _store.delete(key: 'token'); } else { await _store.write(key: 'token', value: t); } }

  Uri _u(String p) => Uri.parse('$server/api$p');
  Map<String, String> get _dev => {if (installId != null) 'X-Device-Id': installId!, if (deviceName != null) 'X-Device-Name': deviceName!.replaceAll(RegExp(r'[^\x20-\x7E]'), ''), 'X-App-Build': '$_build', 'X-Lang': L.lang.value};
  Map<String, String> get _h => {'Content-Type': 'application/json', if (token != null) 'Authorization': 'Bearer $token', ..._dev};
  String fileUrl(String id) => '$server/api/files/$id?access_token=${Uri.encodeComponent(token ?? '')}';

  dynamic _handle(http.Response r) {
    final body = r.body.isEmpty ? null : jsonDecode(utf8.decode(r.bodyBytes));
    if (r.statusCode >= 200 && r.statusCode < 300) return body;
    if (r.statusCode == 401) setToken(null);
    final msg = body is Map ? (body['errors'] is List ? (body['errors'] as List).join('\n') : body['message']?.toString()) : null;
    throw ApiException(r.statusCode, msg ?? 'Request failed (${r.statusCode})');
  }
  Future<dynamic> get(String p) async => _handle(await client.get(_u(p), headers: _h).timeout(const Duration(seconds: 30)));
  Future<dynamic> post(String p, [Object? b]) async => _handle(await client.post(_u(p), headers: _h, body: jsonEncode(b ?? {})).timeout(const Duration(seconds: 30)));
  Future<dynamic> patch(String p, Object b) async => _handle(await client.patch(_u(p), headers: _h, body: jsonEncode(b)).timeout(const Duration(seconds: 30)));
  Future<dynamic> put(String p, Object b) async => _handle(await client.put(_u(p), headers: _h, body: jsonEncode(b)).timeout(const Duration(seconds: 30)));
  Future<dynamic> delete(String p) async => _handle(await client.delete(_u(p), headers: _h).timeout(const Duration(seconds: 30)));
  Future<dynamic> upload(String p, File f, {Map<String, String> fields = const {}}) async {
    final req = http.MultipartRequest('POST', _u(p))..headers.addAll({if (token != null) 'Authorization': 'Bearer $token', ..._dev})..fields.addAll(fields);
    req.files.add(await http.MultipartFile.fromPath('file', f.path));
    return _handle(await http.Response.fromStream(await client.send(req).timeout(const Duration(seconds: 120))));
  }
  /// Downloads an authorized file (e.g. payslip PDF) to app documents and returns its path.
  Future<String> download(String p, String name) async {
    final r = await client.get(_u(p), headers: _h);
    if (r.statusCode != 200) throw ApiException(r.statusCode, 'Download failed');
    final dir = await getApplicationDocumentsDirectory();
    final f = File('${dir.path}/$name'); await f.writeAsBytes(r.bodyBytes); return f.path;
  }
}

class ApiException implements Exception { final int status; final String message; ApiException(this.status, this.message); @override String toString() => message; }
