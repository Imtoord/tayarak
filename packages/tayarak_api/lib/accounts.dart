part of 'tayarak_api.dart';

/// Accepts the way people write Egyptian numbers: 010…, ٠١٠…, +20 10…
String? phoneNumber(String input) {
  final digits = StringBuffer();
  for (final rune in input.runes) {
    if (rune >= 0x660 && rune <= 0x669) {
      digits.write(rune - 0x660);
    } else if (rune >= 0x6f0 && rune <= 0x6f9) {
      digits.write(rune - 0x6f0);
    } else if (!' \t().-\u2066\u2069\u200e\u200f'.contains(
      String.fromCharCode(rune),
    )) {
      digits.writeCharCode(rune);
    }
  }
  var value = digits.toString();
  if (RegExp(r'^01\d{9}$').hasMatch(value)) value = '+2$value';
  if (value.startsWith('00')) value = '+${value.substring(2)}';
  return RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value) ? value : null;
}

class PhoneCode {
  PhoneCode.fromJson(Json value)
    : id = text(value['challengeId']),
      simulatedCode = value['simulatedCode'] as String?,
      resendAt = DateTime.parse(text(value['resendAt']));
  final String id;

  /// Present only in the offline demo, where no message is really sent.
  final String? simulatedCode;
  final DateTime resendAt;
}

class AccountView {
  AccountView.fromJson(Json value)
    : phone = text(value['phone']),
      name = text(value['displayName']),
      role = value['role'] as String? ?? '',
      sessions = objects(value['sessions']).length;
  final String phone, name, role;
  final int sessions;
}

enum CodePurpose {
  signUp('auth/sign-up/code'),
  recovery('auth/recovery/code'),
  phone('auth/phone/code');

  const CodePurpose(this.path);
  final String path;
}

extension AccountCalls on TayarakApi {
  /// Says what a refusal means for this step instead of the general text.
  Future<T> _explain<T>(Future<T> call, Map<int, String> texts) async {
    try {
      return await call;
    } on ApiException catch (e) {
      final known = texts[e.status];
      // The delivery-area refusal is a 409 too, but it has its own clear text.
      if (known == null || e.message == outsideDeliveryAreaMessage) rethrow;
      throw ApiException(e.status, known);
    }
  }

  Future<PhoneCode> sendPhoneCode(
    CodePurpose purpose,
    String phone, {
    String? password,
  }) => _explain(
    _request(
      'POST',
      purpose.path,
      public: purpose != CodePurpose.phone,
      body: {'phone': phone, 'password': ?password},
    ).then((value) => PhoneCode.fromJson(jsonObject(value))),
    {
      400: tr('كلمة المرور الحالية غلط.'),
      429: tr('اتبعت كود قريب. استنى دقيقة وجرّب تاني.'),
      503: tr('رسايل الموبايل مش مفعّلة حاليًا.'),
    },
  );

  /// Asks for a code by email, to make an account ([rider] or customer) or to set a new password.
  Future<PhoneCode> sendEmailCode(
    String email, {
    required bool recovery,
    required bool rider,
  }) => _explain(
    _request(
      'POST',
      recovery
          ? 'auth/email/recovery/code'
          : rider
          ? 'auth/rider/sign-up/code'
          : 'auth/customer/sign-up/code',
      public: true,
      // One email may hold a customer and a Rider account: recovery says which.
      body: {
        'email': email,
        if (recovery) 'role': rider ? 'RIDER' : 'CUSTOMER',
      },
    ).then((value) => PhoneCode.fromJson(jsonObject(value))),
    {
      400: tr('الإيميل مش مظبوط. راجعه.'),
      429: tr('اتبعت كود قريب. استنى دقيقة وجرّب تاني.'),
      503: tr('التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.'),
    },
  );

  Future<String> verifyEmailCode(PhoneCode sent, String code) => _explain(
    _request(
      'POST',
      'auth/email/verify',
      public: true,
      body: {'challengeId': sent.id, 'code': code},
    ).then((value) => text(jsonObject(value)['ticket'])),
    {400: tr('الكود غلط أو خلص وقته.')},
  );

  /// Where a new Rider may work, and with which vehicles, before there is a session.
  Future<List<({String id, String name, List<String> vehicles})>>
  riderRegions() async {
    final options = jsonObject(
      await _request('GET', 'auth/rider/sign-up/options', public: true),
    );
    return [
      for (final row in objects(options['regions']))
        (
          id: text(row['id']),
          name: text(row['name']),
          vehicles: [
            if (row['vehicles'] case final List<Object?> all)
              for (final v in all)
                if (liveVehicles.containsKey(v)) v! as String,
          ],
        ),
    ];
  }

  /// Makes the Rider's account and signs in. Offers start once staff accept it.
  Future<Identity> riderSignUp(
    String ticket, {
    required String name,
    required String phone,
    required String regionId,
    required String vehicle,
    required String password,
  }) async {
    _clear();
    final login = await _explain(
      _request(
        'POST',
        'auth/rider/sign-up',
        public: true,
        body: {
          'ticket': ticket,
          'displayName': name,
          'phone': phone,
          'regionId': regionId,
          'vehicleType': vehicle,
          'password': password,
        },
      ),
      {
        400: tr(
          'راجع البيانات. لو كلمة المرور سهلة غيّرها، ولو عدّى وقت طويل ابدأ من الأول.',
        ),
        409: tr('الرقم أو الإيميل ده عليه حساب. سجّل دخولك.'),
      },
    );
    return _open(jsonObject(login), 'RIDER');
  }

  /// Makes the customer's account and signs in.
  Future<Identity> customerSignUp(
    String ticket, {
    required String name,
    required String phone,
    required String password,
  }) async {
    _clear();
    final login = await _explain(
      _request(
        'POST',
        'auth/customer/sign-up',
        public: true,
        body: {
          'ticket': ticket,
          'displayName': name,
          'phone': phone,
          'password': password,
        },
      ),
      {
        400: tr(
          'راجع البيانات. لو كلمة المرور سهلة غيّرها، ولو عدّى وقت طويل ابدأ من الأول.',
        ),
        409: tr('الرقم أو الإيميل ده عليه حساب. سجّل دخولك.'),
      },
    );
    return _open(jsonObject(login), 'CUSTOMER');
  }

  Future<void> recoverByEmail(
    String ticket,
    String password, {
    required bool rider,
  }) => _explain(
    _request(
      'POST',
      'auth/email/recovery',
      public: true,
      body: {
        'ticket': ticket,
        'password': password,
        'role': rider ? 'RIDER' : 'CUSTOMER',
      },
    ),
    {
      400: tr('راجع كلمة المرور الجديدة. لو عدّى وقت طويل ابدأ من الأول.'),
      409: tr('مفيش حساب بالإيميل ده يترجع من هنا. كلّم الإدارة.'),
    },
  );

  /// Returns a ticket that proves the phone for one next step.
  Future<String> verifyPhoneCode(PhoneCode sent, String code) => _explain(
    _request(
      'POST',
      'auth/code/verify',
      public: true,
      body: {'challengeId': sent.id, 'code': code},
    ).then((value) => text(jsonObject(value)['ticket'])),
    {400: tr('الكود غلط أو خلص وقته.')},
  );

  Future<Identity> signUp(String ticket, String name, String password) async {
    _clear();
    final login = await _explain(
      _request(
        'POST',
        'auth/sign-up',
        public: true,
        body: {'ticket': ticket, 'displayName': name, 'password': password},
      ),
      {
        400: tr('الخطوة خلص وقتها. ابدأ من الأول.'),
        409: tr('الرقم ده عليه حساب. سجّل دخولك أو استرجع كلمة المرور.'),
      },
    );
    return _open(jsonObject(login), 'CUSTOMER');
  }

  Future<void> recoverPassword(String ticket, String password) => _explain(
    _request(
      'POST',
      'auth/recovery',
      public: true,
      body: {'ticket': ticket, 'password': password},
    ),
    {
      400: tr('الخطوة خلص وقتها. ابدأ من الأول.'),
      409: tr('مفيش حساب بالرقم ده يترجع من هنا.'),
    },
  );

  Future<void> activateAccount(String phone, String code, String password) =>
      _explain(
        _request(
          'POST',
          'auth/activate',
          public: true,
          body: {'phone': phone, 'code': code, 'password': password},
        ),
        {
          400: tr(
            'الكود أو الرقم غلط، أو الكود خلص وقته. اطلب كود جديد من الإدارة.',
          ),
        },
      );

  Future<AccountView> account() async =>
      AccountView.fromJson(jsonObject(await _request('GET', 'auth/account')));
  Future<AccountView> rename(String name) async {
    final view = AccountView.fromJson(
      jsonObject(
        await _request('PATCH', 'auth/account', body: {'displayName': name}),
      ),
    );
    identity = Identity(
      id: identity!.id,
      name: view.name,
      role: identity!.role,
    );
    return view;
  }

  Future<void> changePassword(String current, String next) => _explain(
    _request(
      'POST',
      'auth/password',
      body: {'currentPassword': current, 'newPassword': next},
    ),
    {400: tr('كلمة المرور الحالية غلط، أو الجديدة زي القديمة.')},
  );
  Future<AccountView> changePhone(String ticket) async => AccountView.fromJson(
    jsonObject(
      await _explain(_request('POST', 'auth/phone', body: {'ticket': ticket}), {
        409: tr('الرقم ده عليه حساب تاني.'),
      }),
    ),
  );
  Future<void> endOtherSessions() =>
      _request('POST', 'auth/sessions/end-others');

  /// Roadmap F5e. Personal details are removed; orders and money records keep only a pseudonymous ID.
  Future<void> deleteAccount(String password) async {
    await _explain(
      _request(
        'POST',
        'auth/account/deletion',
        body: {'password': password, 'confirm': 'DELETE'},
      ),
      {
        400: tr('كلمة المرور غلط.'),
        403: tr('الحساب ده بيتقفل من الإدارة. كلّم الدعم.'),
        409: tr('لسه عندك طلبات مفتوحة أو فلوس مع طيارك. خلّصها الأول.'),
      },
    );
    // The service already ended every session; this forgets this one here, and any stored sign-in.
    await logout();
  }
}
