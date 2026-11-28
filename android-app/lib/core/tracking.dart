import 'dart:async';
import 'dart:convert';

import 'package:battery_plus/battery_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'point_queue.dart';

/// Module 5 on the phone: location is collected ONLY between punch-in and punch-out, with consent,
/// and always with a visible notification ("Duty tracking on"). It stops when the server says so
/// (punch-out, consent withdrawn, maximum duty length) – the server refuses points outside a duty session anyway.
class DutyTracker extends ChangeNotifier {
  DutyTracker._();
  static final DutyTracker I = DutyTracker._();

  final PointQueue queue = PointQueue();
  StreamSubscription<Position>? _sub;
  Timer? _flushTimer;
  int intervalSec = 120;
  bool active = false;
  DateTime? lastSent;
  String? lastError;
  final _battery = Battery();

  /// asks for location permission (while-in-use is enough – tracking runs as a visible foreground service)
  static Future<String?> ensurePermission() async {
    if (!await Geolocator.isLocationServiceEnabled()) return 'Turn on Location (GPS) in phone settings';
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied) return 'Location permission is needed to punch in';
    if (p == LocationPermission.deniedForever) return 'Location permission is blocked – allow it in Settings → Apps → SDI Workforce → Permissions';
    return null;
  }

  /// one accurate fix for punch-in / punch-out
  static Future<Position> currentFix() => Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 25)),
      );

  Future<void> restoreQueue() async {
    final p = await SharedPreferences.getInstance();
    final s = p.getString('gps_queue');
    if (s != null) queue.restore(jsonDecode(s) as List<dynamic>);
  }

  Future<void> _persist() async {
    final p = await SharedPreferences.getInstance();
    await p.setString('gps_queue', jsonEncode(queue.toJson()));
  }

  Future<void> start({int? pingIntervalSec}) async {
    if (active) return;
    intervalSec = pingIntervalSec ?? intervalSec;
    if (await ensurePermission() != null) return;
    active = true;
    notifyListeners();
    final settings = AndroidSettings(
      accuracy: LocationAccuracy.high,
      distanceFilter: 20,
      intervalDuration: Duration(seconds: intervalSec),
      foregroundNotificationConfig: const ForegroundNotificationConfig(
        notificationTitle: 'Duty tracking on',
        notificationText: 'Your location is shared with your company until you punch out.',
        enableWakeLock: true,
      ),
    );
    _sub = Geolocator.getPositionStream(locationSettings: settings).listen(_onFix, onError: (Object e) {
      lastError = e.toString();
      notifyListeners();
    });
    _flushTimer = Timer.periodic(Duration(seconds: intervalSec), (_) => flush());
  }

  Future<void> _onFix(Position p) async {
    int? battery;
    try {
      battery = await _battery.batteryLevel;
    } catch (_) {}
    queue.add(Fix(at: p.timestamp, lat: p.latitude, lng: p.longitude, accuracyM: p.accuracy.round(), speedMps: p.speed, batteryPct: battery, isMocked: p.isMocked));
    await _persist();
  }

  /// sends waiting points; stops tracking when the server says the duty session is over
  Future<void> flush() async {
    if (queue.isEmpty) return;
    final batch = queue.nextBatch();
    try {
      final r = await Api.I.post('/gps/points', {'points': batch.map((f) => f.toJson()).toList()});
      queue.confirm(batch);
      await _persist();
      lastSent = DateTime.now();
      lastError = null;
      if (r is Map && r['trackingActive'] == false) {
        queue.clear();
        await _persist();
        await stop();
        return;
      }
      if (r is Map && r['intervalSec'] is int && r['intervalSec'] != intervalSec) {
        intervalSec = r['intervalSec'] as int; // admin changed the interval
        await stop(keepQueue: true);
        await start();
      }
    } catch (e) {
      lastError = e.toString(); // offline – points stay queued and are sent later
    }
    notifyListeners();
  }

  Future<void> stop({bool keepQueue = false}) async {
    await _sub?.cancel();
    _sub = null;
    _flushTimer?.cancel();
    _flushTimer = null;
    active = false;
    if (!keepQueue) {
      queue.clear();
      await _persist();
    }
    notifyListeners();
  }
}
