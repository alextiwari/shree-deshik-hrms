import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Login state. The token is kept in Android's encrypted storage; it is never written to plain files.
class Session extends ChangeNotifier {
  Session._();
  static final Session I = Session._();
  static const _secure = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));

  /// set at build time with --dart-define=API_BASE_URL=https://hrms.example.com ; can be changed on the first screen
  static const String defaultServer = String.fromEnvironment('API_BASE_URL', defaultValue: '');

  String serverUrl = defaultServer;
  String? token;
  Map<String, dynamic>? user;
  bool mustChangePassword = false;
  String? expiredMessage;

  bool get loggedIn => token != null && user != null;
  int? get employeeId => user?['employeeId'] as int?;
  String get role => (user?['role'] ?? 'employee') as String;
  bool get isManager => role != 'employee';
  String get name => (user?['name'] ?? '') as String;

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    serverUrl = p.getString('server_url') ?? defaultServer;
    token = await _secure.read(key: 'token');
    final u = await _secure.read(key: 'user');
    user = u == null ? null : jsonDecode(u) as Map<String, dynamic>;
    mustChangePassword = (await _secure.read(key: 'must_change')) == '1';
  }

  Future<void> setServer(String url) async {
    serverUrl = url.trim();
    final p = await SharedPreferences.getInstance();
    await p.setString('server_url', serverUrl);
    notifyListeners();
  }

  Future<void> save(Map<String, dynamic> login) async {
    token = login['accessToken'] as String;
    user = Map<String, dynamic>.from(login['user'] as Map);
    mustChangePassword = login['mustChangePassword'] == true;
    expiredMessage = null;
    await _secure.write(key: 'token', value: token);
    await _secure.write(key: 'user', value: jsonEncode(user));
    await _secure.write(key: 'must_change', value: mustChangePassword ? '1' : '0');
    notifyListeners();
  }

  Future<void> passwordChanged() async {
    mustChangePassword = false;
    await _secure.write(key: 'must_change', value: '0');
    notifyListeners();
  }

  Future<void> logout() async {
    token = null;
    user = null;
    await _secure.delete(key: 'token');
    await _secure.delete(key: 'user');
    notifyListeners();
  }

  /// called when the server says the login is no longer valid (expired, disabled or exited)
  void expire() {
    expiredMessage = 'Your session ended – please log in again';
    logout();
  }
}
