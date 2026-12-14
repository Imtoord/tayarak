import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/live_return_screen.dart';
import 'package:tayarak_api/photo.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// A photo full of detail, the hardest kind to shrink.
img.Image busyPhoto(int width, int height, {int grain = 60}) {
  final random = Random(7), photo = img.Image(width: width, height: height);
  for (final p in photo) {
    final n = random.nextInt(grain);
    p.setRgb((p.x ~/ 6 + n) % 256, (p.y ~/ 6 + n) % 256, 90 + n);
  }
  return photo;
}

void main() {
  test(
    'a detailed photo leaves the phone small, upright and without its details',
    () {
      final photo = busyPhoto(1600, 1200);
      photo.exif.imageIfd.orientation = 6;
      final camera = img.encodeJpg(photo, quality: 92);
      final small = smallPhoto(camera)!;
      expect(camera.length, greaterThan(400000), reason: 'refused as it was');
      expect(small.length, lessThanOrEqualTo(390000));
      final shown = img.decodeJpg(small)!;
      expect(shown.height, greaterThan(shown.width), reason: 'turned upright');
      expect(max(shown.width, shown.height), lessThanOrEqualTo(1280));
      expect(shown.exif.imageIfd.orientation, anyOf(isNull, 1));
    },
  );

  test(
    'an ordinary photo weighs at most 200 KB; a receipt keeps more pixels',
    () {
      final camera = img.encodeJpg(
        busyPhoto(1600, 1200, grain: 4),
        quality: 92,
      );
      expect(smallPhoto(camera)!.length, lessThanOrEqualTo(photoTarget));
      final receipt = img.decodeJpg(smallPhoto(camera, longest: 1600)!)!;
      expect(receipt.width, 1600);
    },
  );

  test('a see-through picture gets a white background; nonsense and tiny pictures are refused', () {
    final clear = img.Image(width: 400, height: 300, numChannels: 4);
    final pixel = img
        .decodeJpg(smallPhoto(img.encodePng(clear))!)!
        .getPixel(9, 9);
    expect(pixel.r, greaterThan(250));
    expect(smallPhoto(utf8.encode('not a picture')), isNull);
    expect(smallPhoto(img.encodeJpg(busyPhoto(150, 900))), isNull);
  });

  final jpeg = Uint8List.fromList(img.encodeJpg(busyPhoto(220, 220)));
  http.Response json(Object value, [int status = 200]) => http.Response(
    jsonEncode(value),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
  http.Response? signIn(http.Request request) {
    if (request.url.path.endsWith('/login')) {
      return json({
        'accessToken': 'A' * 43,
        'expiresAt': DateTime.now()
            .add(const Duration(hours: 1))
            .toIso8601String(),
      });
    }
    return request.url.path.endsWith('/me')
        ? json({'id': 'u1', 'displayName': 'عميل', 'role': 'CUSTOMER'})
        : null;
  }

  Future<TayarakApi> signedIn(
    WidgetTester tester,
    Future<http.Response> Function(http.Request) answer,
  ) async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient(
        (request) async => signIn(request) ?? await answer(request),
      ),
    );
    await tester.runAsync(
      () => api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'CUSTOMER',
      ),
    );
    return api;
  }

  testWidgets(
    'a chat photo with an unknown result is sent again under the same key, then shown',
    (tester) async {
      final keys = <String>[];
      var stored = false;
      final api = await signedIn(tester, (request) async {
        if (request.method == 'POST' && request.url.path.endsWith('/photos')) {
          expect(request.headers['content-type'], startsWith('image/jpeg'));
          expect(request.bodyBytes, jpeg);
          keys.add(request.headers['Idempotency-Key']!);
          if (keys.length == 1) throw http.ClientException('lost');
          stored = true;
          return json({'id': 'm1'}, 201);
        }
        if (request.url.path.endsWith('/photos/m1')) {
          return http.Response.bytes(
            jpeg,
            200,
            headers: {'content-type': 'image/jpeg'},
          );
        }
        return json({
          'items': [
            if (stored)
              {
                'id': 'm1',
                'sequence': 1,
                'body': 'صورة',
                'kind': 'PHOTO',
                'mine': true,
                'senderRole': 'CUSTOMER',
                'createdAt': '2026-12-14T10:00:00.000Z',
                'createdAtCairo': '14/12/2026، 12:00 م',
              },
          ],
          'closed': false,
          'unreadCount': 0,
          'peerReadSequence': 0,
          'nextBefore': null,
        });
      });
      final before = Photos.choose;
      Photos.choose = (_) async => jpeg;
      addTearDown(() => Photos.choose = before);
      await tester.pumpWidget(
        MaterialApp(
          home: ChatScreen(
            api: api,
            orderId: 'o1',
            channel: 'rider',
            title: 'محادثة',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('ابعت صورة'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ابعت نفس الرسالة تاني'));
      await tester.pumpAndSettle();
      expect(keys, hasLength(2));
      expect(keys.toSet(), hasLength(1));
      expect(find.byType(PrivatePhoto), findsOneWidget);
      expect(find.byType(Image), findsOneWidget, reason: 'the picture loaded');
      expect(find.bySemanticsLabel('صورة في المحادثة'), findsWidgets);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'return photos go after the request; one that fails is sent again without asking twice',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 3600);
      addTearDown(tester.view.reset);
      var asked = 0;
      final keys = <String>[];
      final api = await signedIn(tester, (request) async {
        if (request.url.path.endsWith('/live/returns/c1/photos')) {
          keys.add(request.headers['Idempotency-Key']!);
          return keys.length == 1 ? json({}, 503) : json({'id': 'p1'}, 201);
        }
        if (request.method == 'POST') {
          asked++;
          return json({'id': 'c1'}, 201);
        }
        return json({
          'shops': [
            if (asked == 0)
              {
                'vendorOrderId': 'v1',
                'shop': 'محل',
                'hold': null,
                'items': [
                  {'orderItemId': 'i1', 'name': 'جبنة', 'returnableQty': 1},
                ],
              },
          ],
          'cases': [
            if (asked > 0)
              {
                'id': 'c1',
                'shop': 'محل',
                'state': 'REQUESTED',
                'goodsPiasters': 4500,
                'refundState': 'AFTER_GOODS_BACK',
                'refund': null,
                'photos': [
                  if (keys.length > 1)
                    {
                      'id': 'p1',
                      'uploadedAt': '2026-12-14T10:00:00Z',
                      'deletedAt': null,
                    },
                ],
              },
          ],
        });
      });
      final before = Photos.choose;
      Photos.choose = (_) async => jpeg;
      addTearDown(() => Photos.choose = before);
      await tester.pumpWidget(
        MaterialApp(
          home: LiveReturnScreen(api: api, orderId: 'o1'),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('محل').first);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('أكتر'));
      await tester.tap(find.text('تالف'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ضيف صورة للمشكلة (اختياري)'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ابعت طلب الإرجاع'));
      await tester.pumpAndSettle();
      expect((asked, keys.length), (1, 1));
      await tester.tap(find.text('ابعت نفس الصورة تاني'));
      await tester.pumpAndSettle();
      expect((asked, keys.length, keys.toSet().length), (1, 2, 1));
      expect(find.text('صور المشكلة'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
