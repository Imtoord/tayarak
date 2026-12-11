import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/rider_photo_screen.dart';

http.Response reply(dynamic value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
http.Response jpeg(List<int> bytes) =>
    http.Response.bytes(bytes, 200, headers: {'content-type': 'image/jpeg'});

/// A landscape camera photo stored sideways, as many phones do: red on the left, blue on the right, with the note
/// "turn 90° clockwise" (EXIF orientation 6) and a fake camera model that must not survive.
Uint8List sidewaysPhoto({int width = 1200, int height = 900}) {
  final photo = img.Image(width: width, height: height);
  for (final p in photo) {
    p
      ..r = p.x < width ~/ 2 ? 220 : 20
      ..g = 20
      ..b = p.x < width ~/ 2 ? 20 : 220;
  }
  photo.exif.imageIfd.orientation = 6;
  photo.exif.imageIfd['Model'] = img.IfdValueAscii('Synthetic Camera');
  return img.encodeJpg(photo, quality: 90);
}

Future<TayarakApi> rider(
  Future<http.Response> Function(http.Request) handler,
  List<http.Request> sent,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://api.example.com/api/'),
    transport: MockClient((r) async {
      if (r.url.path.endsWith('login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (r.url.path.endsWith('me')) {
        return reply({
          'id': 'rider',
          'displayName': 'مندوب تجريبي',
          'role': 'RIDER',
        });
      }
      if (r.method == 'POST') sent.add(r);
      return handler(r);
    }),
  );
  await api.login(
    '+10000000000000',
    'synthetic test password',
    requiredRole: 'RIDER',
  );
  return api;
}

Widget host(Widget child) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);

void main() {
  group('squareFace', () {
    test('turns the photo upright, keeps the centred square, shrinks it and drops camera details', () {
      final input = sidewaysPhoto();
      final out = squareFace(input)!;
      final face = img.decodeJpg(out)!;
      expect([face.width, face.height], [faceSide, faceSide]);
      expect(
        face.exif.isEmpty,
        isTrue,
        reason: 'no orientation, camera or GPS',
      );
      expect(
        latin1.decode(out, allowInvalid: true),
        isNot(contains('Synthetic Camera')),
      );
      // Turned clockwise, the red left half is now on top and the blue right half below.
      final top = face.getPixel(faceSide ~/ 2, 60),
          bottom = face.getPixel(faceSide ~/ 2, faceSide - 60);
      expect(top.r, greaterThan(150));
      expect(top.b, lessThan(100));
      expect(bottom.b, greaterThan(150));
      expect(bottom.r, lessThan(100));
      expect(
        out.length,
        lessThan(400000),
        reason: 'the service accepts 400 KB',
      );
    });

    test('a busy photo is saved at a lower quality until it fits', () {
      final busy = img.Image(width: 1600, height: 1600);
      for (final p in busy) {
        p
          ..r = (p.x * 7919 + p.y * 104729) % 256
          ..g = (p.x * 31 ^ p.y * 17) % 256
          ..b = (p.x * p.y) % 256;
      }
      final out = squareFace(img.encodeJpg(busy, quality: 95))!;
      expect(out.length, lessThanOrEqualTo(380000));
      expect(img.decodeJpg(out)!.width, faceSide);
    });

    test('a small photo keeps its size; one too small for a face or not a photo is refused', () {
      final small = squareFace(sidewaysPhoto(width: 400, height: 300))!;
      expect(img.decodeJpg(small)!.width, 300);
      expect(squareFace(sidewaysPhoto(width: 300, height: 150)), isNull);
      expect(squareFace(utf8.encode('not a photo')), isNull);
    });
  });

  testWidgets(
    'sends the prepared photo once and shows it waiting while the old one stays',
    (t) async {
      t.view.physicalSize = const Size(420, 1400);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final sent = <http.Request>[];
      final old = squareFace(sidewaysPhoto(width: 400, height: 400))!;
      var waiting = false;
      final api = await rider((r) async {
        final path = r.url.path;
        if (path.endsWith('/rider/photo/status')) {
          return reply({
            'inUse': true,
            'waitingSince': waiting ? '2026-12-11T10:00:00.000Z' : null,
            'refusedBecause': null,
          });
        }
        if (path.endsWith('/rider/photo') && r.method == 'POST') {
          waiting = true;
          return reply({'id': 'p2', 'status': 'PENDING'}, 201);
        }
        if (path.endsWith('/rider/photo')) return jpeg(old);
        return reply({'message': 'unexpected $path'}, 404);
      }, sent);
      var asked = 0;
      await t.pumpWidget(
        host(
          RiderPhotoScreen(
            api: api,
            photo: () async {
              asked++;
              return sidewaysPhoto();
            },
            prepare: (p) async => squareFace(p),
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(
        find.text('دي الصورة اللي العميل بيشوفها وانت شايل طلبه بس.'),
        findsOneWidget,
      );
      expect(
        find.bySemanticsLabel('صورتك اللي العميل بيشوفها'),
        findsOneWidget,
      );
      expect(find.text('صورتك الجديدة مستنية المراجعة'), findsNothing);

      await t.tap(find.text('صوّر صورة جديدة'));
      await t.pumpAndSettle();
      expect(asked, 1);
      expect(sent, hasLength(1));
      final post = sent.single;
      expect(post.headers['content-type'], 'image/jpeg');
      expect(post.headers['idempotency-key'], isNotEmpty);
      final face = img.decodeJpg(post.bodyBytes)!;
      expect([face.width, face.height], [faceSide, faceSide]);
      expect(find.text('صورتك اتبعتت ومستنية المراجعة.'), findsOneWidget);
      expect(find.text('صورتك الجديدة مستنية المراجعة'), findsOneWidget);
      expect(find.text('صوّر صورة تانية بدالها'), findsOneWidget);
      expect(find.text('ابعت نفس الصورة تاني'), findsNothing);
    },
  );

  testWidgets('a failed send can be repeated with the same photo and key', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final sent = <http.Request>[];
    var fail = true;
    final api = await rider((r) async {
      final path = r.url.path;
      if (path.endsWith('/rider/photo/status')) {
        return reply({
          'inUse': false,
          'waitingSince': fail ? null : '2026-12-11T10:00:00.000Z',
          'refusedBecause': fail ? 'The face is not clear' : null,
        });
      }
      if (path.endsWith('/rider/photo') && r.method == 'POST') {
        return fail
            ? reply({'message': 'busy'}, 500)
            : reply({'id': 'p3', 'status': 'PENDING'}, 201);
      }
      return reply({'message': 'none'}, 404);
    }, sent);
    await t.pumpWidget(
      host(
        RiderPhotoScreen(
          api: api,
          photo: () async => sidewaysPhoto(),
          prepare: (p) async => squareFace(p),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('لسه مفيش صورة العميل يشوفها.'), findsOneWidget);
    expect(find.textContaining('The face is not clear'), findsOneWidget);

    await t.tap(find.text('صوّر صورة جديدة'));
    await t.pumpAndSettle();
    expect(find.byType(Notice), findsWidgets);
    fail = false;
    await t.tap(find.text('ابعت نفس الصورة تاني'));
    await t.pumpAndSettle();
    expect(sent, hasLength(2));
    expect(
      sent[1].headers['idempotency-key'],
      sent[0].headers['idempotency-key'],
    );
    expect(sent[1].bodyBytes, sent[0].bodyBytes);
    expect(find.text('صورتك الجديدة مستنية المراجعة'), findsOneWidget);
    expect(find.text('ابعت نفس الصورة تاني'), findsNothing);
  });
}
