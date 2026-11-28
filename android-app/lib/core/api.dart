import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import 'session.dart';

/// Error returned by the server (message is already user-friendly).
class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => message;
}

/// A file to upload (photo, bill, document, sound).
class Upload {
  Upload(this.field, this.path, this.mime);
  final String field;
  final String path;
  final String mime; // e.g. image/jpeg – the server checks the real content too
}

/// Thin client for the NestJS API – the same endpoints as the admin web and the Windows app.
class Api {
  Api._();
  static final Api I = Api._();
  final http.Client _c = http.Client();
  static const _timeout = Duration(seconds: 30);

  Uri _u(String path, [Map<String, String>? q]) {
    final base = Session.I.serverUrl.replaceAll(RegExp(r'/+$'), '');
    return Uri.parse('$base/api/v1$path').replace(queryParameters: (q == null || q.isEmpty) ? null : q);
  }

  Map<String, String> get _headers => {
        if (Session.I.token != null) 'Authorization': 'Bearer ${Session.I.token}',
      };

  dynamic _decode(http.Response r) {
    final body = r.body.isEmpty ? null : jsonDecode(utf8.decode(r.bodyBytes));
    if (r.statusCode >= 200 && r.statusCode < 300) return body;
    if (r.statusCode == 401 && Session.I.token != null) Session.I.expire();
    final msg = body is Map ? body['message'] : null;
    throw ApiException(r.statusCode, msg is List ? msg.join(', ') : (msg?.toString() ?? 'Server error ${r.statusCode}'));
  }

  Future<dynamic> get(String path, [Map<String, String>? q]) async {
    try {
      return _decode(await _c.get(_u(path, q), headers: _headers).timeout(_timeout));
    } on SocketException {
      throw ApiException(0, 'No internet connection');
    }
  }

  Future<dynamic> send(String method, String path, [Object? body]) async {
    final req = http.Request(method, _u(path))
      ..headers.addAll({..._headers, 'Content-Type': 'application/json'})
      ..body = jsonEncode(body ?? {});
    try {
      return _decode(await http.Response.fromStream(await _c.send(req).timeout(_timeout)));
    } on SocketException {
      throw ApiException(0, 'No internet connection');
    }
  }

  Future<dynamic> post(String path, [Object? body]) => send('POST', path, body);
  Future<dynamic> put(String path, [Object? body]) => send('PUT', path, body);
  Future<dynamic> delete(String path) => send('DELETE', path);

  /// multipart form with fields and files
  Future<dynamic> multipart(String path, Map<String, String> fields, List<Upload> files) async {
    final req = http.MultipartRequest('POST', _u(path))
      ..headers.addAll(_headers)
      ..fields.addAll(fields);
    for (final f in files) {
      req.files.add(await http.MultipartFile.fromPath(f.field, f.path, contentType: MediaType.parse(f.mime)));
    }
    try {
      return _decode(await http.Response.fromStream(await _c.send(req).timeout(const Duration(seconds: 90))));
    } on SocketException {
      throw ApiException(0, 'No internet connection');
    }
  }

  /// raw bytes (payslip PDF, sound files)
  Future<Uint8List> bytes(String path) async {
    final r = await _c.get(_u(path), headers: _headers).timeout(const Duration(seconds: 60));
    if (r.statusCode != 200) _decode(r);
    return r.bodyBytes;
  }

  /// public URL of a brand image
  String absolute(String apiPath) => '${Session.I.serverUrl.replaceAll(RegExp(r'/+$'), '')}$apiPath';
}

/// Guess the upload type from the file name (camera photos are JPEG).
String mimeFor(String path) {
  final p = path.toLowerCase();
  if (p.endsWith('.png')) return 'image/png';
  if (p.endsWith('.webp')) return 'image/webp';
  if (p.endsWith('.pdf')) return 'application/pdf';
  if (p.endsWith('.mp3')) return 'audio/mpeg';
  if (p.endsWith('.m4a') || p.endsWith('.aac')) return 'audio/mp4';
  if (p.endsWith('.wav')) return 'audio/wav';
  if (p.endsWith('.ogg')) return 'audio/ogg';
  return 'image/jpeg';
}
