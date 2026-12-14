import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

/// Punch selfie with the FRONT camera, always. image_picker's "front camera" is only a hint that many phones' camera apps
/// ignore (they open the back camera), so the app shows its own camera screen. Falls back to the phone camera app.
Future<XFile?> takeSelfie(BuildContext context) async {
  try {
    final cams = await availableCameras();
    final front = cams.where((c) => c.lensDirection == CameraLensDirection.front).toList();
    if (front.isEmpty) throw StateError('no front camera');
    if (!context.mounted) return null;
    return await Navigator.of(context).push<XFile?>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => _SelfiePage(cam: front.first)));
  } catch (_) {
    return ImagePicker().pickImage(source: ImageSource.camera, preferredCameraDevice: CameraDevice.front, imageQuality: 55, maxWidth: 800);
  }
}

class _SelfiePage extends StatefulWidget { const _SelfiePage({required this.cam}); final CameraDescription cam; @override State<_SelfiePage> createState() => _SelfiePageState(); }
class _SelfiePageState extends State<_SelfiePage> {
  CameraController? c; bool busy = false; Object? err;
  @override void initState() { super.initState(); _start(); }
  Future<void> _start() async {
    final x = CameraController(widget.cam, ResolutionPreset.medium, enableAudio: false, imageFormatGroup: ImageFormatGroup.jpeg);
    try { await x.initialize(); if (!mounted) { await x.dispose(); return; } setState(() => c = x); } catch (e) { await x.dispose(); if (mounted) setState(() => err = e); }
  }
  @override void dispose() { c?.dispose(); super.dispose(); }
  Future<void> _snap() async {
    final x = c; if (x == null || !x.value.isInitialized || busy) return; setState(() => busy = true);
    try { final f = await x.takePicture(); if (mounted) Navigator.of(context).pop(f); } catch (_) { if (mounted) setState(() => busy = false); }
  }
  @override Widget build(BuildContext context) {
    final x = c;
    return Scaffold(backgroundColor: Colors.black, body: SafeArea(child: Stack(children: [
      Center(child: err != null ? const Icon(Icons.no_photography_outlined, color: Colors.white54, size: 64)
        : x == null ? const CircularProgressIndicator(color: Colors.white)
        : ClipRRect(borderRadius: BorderRadius.circular(18), child: AspectRatio(aspectRatio: 1 / x.value.aspectRatio, child: CameraPreview(x)))),
      Positioned(top: 8, left: 8, child: IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.close, color: Colors.white, size: 28))),
      Positioned(left: 0, right: 0, bottom: 28, child: Center(child: GestureDetector(onTap: err != null ? () => Navigator.of(context).pop() : _snap,
        child: Container(width: 78, height: 78, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 5)),
          child: Padding(padding: const EdgeInsets.all(5), child: DecoratedBox(decoration: BoxDecoration(shape: BoxShape.circle, color: busy ? Colors.white38 : const Color(0xFFE8611A)))))))),
    ])));
  }
}
