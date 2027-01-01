part of 'tayarak_api.dart';

/// Arabic (٠١٢) and Persian (۰۱۲) digits as 0-9, without the spaces and the marks nobody sees that come along when a
/// number or an address is copied. The service leaves the same ones out of a phone (apps/api/src/validation.ts).
String _plain(String input) => input
    .replaceAllMapped(
      RegExp('[\u0660-\u0669\u06f0-\u06f9]'),
      (digit) => '${digit[0]!.codeUnitAt(0) & 0xf}',
    )
    .replaceAll(
      RegExp(r'[\s\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]'),
      '',
    );

/// An email address as it is sent to the service, which knows only plain digits. The letters stay as typed.
String plainEmail(String input) => _plain(input);

/// Accepts the way people write Egyptian numbers: 010…, ٠١٠…, 2010…, +20 10…, and +20 010… with the 0 left in, which
/// was stored as typed and then never matched the 010… of the next sign-in.
String? phoneNumber(String input) {
  var value = _plain(input).replaceAll(RegExp(r'[().\-]'), '');
  final egyptian = RegExp(r'^(?:(?:\+|00)?20)?0?(1\d{9})$')
      .firstMatch(value)
      ?.group(1);
  if (egyptian != null && egyptian != value) value = '+20$egyptian';
  if (value.startsWith('00')) value = '+${value.substring(2)}';
  return RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value) ? value : null;
}

/// A phone number as people say it and type it: 010… for an Egyptian mobile, any other as it is.
String shownPhone(String phone) =>
    RegExp(r'^\+201\d{9}$').hasMatch(phone) ? '0${phone.substring(3)}' : phone;

class PhoneCode {
  PhoneCode.fromJson(Json value)
    : id = text(value['challengeId']),
      resendAt = DateTime.parse(text(value['resendAt']));
  final String id;

  final DateTime resendAt;
}

class AccountView {
  AccountView.fromJson(Json value)
    : phone = text(value['phone']),
      name = text(value['displayName']),
      role = value['role'] as String? ?? '',
      hasPassword = value['hasPassword'] != false,
      sessions = objects(value['sessions']).length;
  final String phone, name, role;

  /// False for an account made with Google until its owner sets a password: it confirms with Google instead.
  final bool hasPassword;
  final int sessions;
}

/// The last step of an account: a new password, a new account or its activation. It may be saved although its answer was
/// lost, and then its code is used up and the next press is refused. What was typed tells the two apart: when it opens the
/// account, the step was saved.
class LastStep {
  bool _unsure = false;

  /// [signIn] is null for an account without a password.
  Future<void> run(
    Future<void> Function() save,
    Future<void> Function()? signIn,
  ) async {
    try {
      await save();
    } on ApiException catch (refusal) {
      if (refusal.status == 0 || refusal.status >= 500) _unsure = true;
      final used = refusal.status == 400 || refusal.status == 409;
      if (!_unsure || !used || signIn == null) rethrow;
      try {
        await signIn();
      } on ApiException {
        // Not saved after all, or not with this password: the refusal says what to do.
        throw refusal;
      }
    }
  }
}

/// What the service made of a Google account.
sealed class GoogleAnswer {
  const GoogleAnswer();
}

/// It opened an account of this app: signed in.
class GoogleSignedIn extends GoogleAnswer {
  const GoogleSignedIn();
}

/// No account yet: [ticket] takes the last sign-up step, with no code and no password.
class GoogleNewAccount extends GoogleAnswer {
  const GoogleNewAccount(this.ticket, this.email, this.name);
  final String ticket, email;
  final String? name;
}

/// Google does not run this mailbox, so a code has to prove it. [idToken] asks for that code: the answer to it links
/// the Google account, so the next tap signs in at once.
class GoogleNeedsCode extends GoogleAnswer {
  const GoogleNeedsCode(this.email, this.idToken);
  final String email, idToken;
}

/// Codes for a phone account; they go to the email on that account (no SMS, owner 18 December 2026).
enum CodePurpose {
  recovery('auth/recovery/code'),
  phone('auth/phone/code');

  const CodePurpose(this.path);
  final String path;
}

extension AccountCalls on TayarakApi {
  /// A public POST with fields the service takes since 23 December 2026. One from before then refuses a field it does
  /// not know before it uses the ticket, so the same step is sent again without them: a service put back to an older
  /// version must not stop sign-up and recovery.
  Future<dynamic> _requestNew(String path, Json body, Json since) async {
    try {
      return await _request(
        'POST',
        path,
        public: true,
        body: {...body, ...since},
      );
    } on ApiException catch (e) {
      if (e.status != 400 || e.message != _olderService || since.isEmpty) {
        rethrow;
      }
      return _request('POST', path, public: true, body: body);
    }
  }

  /// Says what a refusal means for this step instead of the general text.
  Future<T> _explain<T>(Future<T> call, Map<int, String> texts) async {
    try {
      return await call;
    } on ApiException catch (e) {
      final known = texts[e.status];
      // A refusal whose reason is known already has its own clear text.
      if (known == null || e.known) rethrow;
      throw ApiException(e.status, known);
    }
  }

  Future<PhoneCode> sendPhoneCode(
    CodePurpose purpose,
    String phone, {
    String? password,
    String? googleToken,
  }) => _explain(
    _request(
      'POST',
      purpose.path,
      public: purpose != CodePurpose.phone,
      body: {
        'phone': phone,
        'password': ?password,
        'googleToken': ?googleToken,
      },
    ).then((value) => PhoneCode.fromJson(jsonObject(value))),
    {
      400: googleToken == null
          ? tr('كلمة المرور الحالية غلط.')
          : tr('أكّد بنفس حساب جوجل اللي بتدخل بيه.'),
      409: tr('حسابك مفيهوش إيميل نبعت عليه الكود. كلّم خدمة العملاء.'),
      429: tr('اتبعت كود قريب. استنى دقيقة وجرّب تاني.'),
      503: tr('الأكواد بالإيميل مش مفعّلة حاليًا.'),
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
        'email': plainEmail(email),
        if (recovery) 'role': rider ? 'RIDER' : 'CUSTOMER',
      },
    ).then((value) => PhoneCode.fromJson(jsonObject(value))),
    {
      400: tr('الإيميل مش مظبوط. راجعه.'),
      429: tr('اتبعت كود قريب. استنى دقيقة وجرّب تاني.'),
      503: tr('التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.'),
    },
  );

  /// The code of [GoogleNeedsCode]; [verifyGoogleCode] takes it.
  Future<PhoneCode> sendGoogleCode(
    GoogleNeedsCode account, {
    required bool rider,
  }) => _explain(
    _request(
      'POST',
      'auth/google/code',
      public: true,
      body: {'idToken': account.idToken, 'role': rider ? 'RIDER' : 'CUSTOMER'},
    ).then((value) => PhoneCode.fromJson(jsonObject(value))),
    {
      401: tr('جوجل ما أكدش الحساب. جرّب تاني.'),
      429: tr('اتبعت كود قريب. استنى دقيقة وجرّب تاني.'),
      503: tr('التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.'),
    },
  );

  /// Signed in, or the last step of a new account.
  Future<GoogleAnswer> verifyGoogleCode(
    PhoneCode sent,
    String code, {
    required bool rider,
  }) async {
    _clear();
    final answer = jsonObject(
      await _explain(
        _request(
          'POST',
          'auth/google/verify',
          public: true,
          body: {
            'challengeId': sent.id,
            'code': code,
            if (store != null) 'keepSignedIn': true,
          },
        ),
        {..._googleRefusals, 400: tr('الكود غلط أو خلص وقته.')},
      ),
    );
    return _googleAnswer(answer, '', rider: rider);
  }

  Map<int, String> get _googleRefusals => {
    401: tr('جوجل ما أكدش الحساب. جرّب تاني.'),
    403: tr('الحساب ده مقفول. كلّم خدمة العملاء.'),
    409: tr('مينفعش تدخل بحساب جوجل ده. ادخل برقم موبايلك وكلمة المرور.'),
    503: tr('الدخول بجوجل مش متاح دلوقتي. ادخل برقم موبايلك.'),
  };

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

  /// Makes the Rider's account and signs in, staying signed in like [login]. Offers start once staff accept it.
  /// No code: [ticket] is only for an account that Google proved. An [email] typed here is checked by staff on the call.
  Future<Identity> riderSignUp(
    String? ticket, {
    String? email,
    required String name,
    required String phone,
    required String regionId,
    required String vehicle,
    required String? password,
  }) async {
    _clear();
    final login = await _explain(
      _requestNew(
        'auth/rider/sign-up',
        {
          'ticket': ?ticket,
          'email': ?email,
          'displayName': name,
          'phone': phone,
          'regionId': regionId,
          'vehicleType': vehicle,
          // None after Google: the account signs in with Google.
          'password': ?password,
        },
        {if (store != null) 'keepSignedIn': true},
      ),
      {
        400: ticket == null
            ? tr('راجع البيانات. لو كلمة المرور سهلة غيّرها.')
            : tr(
                'راجع البيانات. لو كلمة المرور سهلة غيّرها، ولو عدّى وقت طويل ابدأ من الأول.',
              ),
        409: ticket == null
            ? tr('الرقم ده عليه حساب. سجّل دخولك.')
            : tr('الرقم أو الإيميل ده عليه حساب. سجّل دخولك.'),
        429: tr('محاولات كتير من هنا. استنى شوية وجرّب تاني.'),
      },
    );
    return _open(jsonObject(login), 'RIDER');
  }

  /// Makes the customer's account and signs in, staying signed in like [login].
  Future<Identity> customerSignUp(
    String ticket, {
    required String name,
    required String phone,
    required String? password,
  }) async {
    _clear();
    final login = await _explain(
      _requestNew(
        'auth/customer/sign-up',
        {
          'ticket': ticket,
          'displayName': name,
          'phone': phone,
          'password': ?password,
        },
        {if (store != null) 'keepSignedIn': true},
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

  /// Sets the new password and signs in with it: the code already proved the person. Returns the phone the account
  /// signs in with, or '' from an older service. Not signed in after it means that the password was saved but the
  /// session could not be read, for example on a dropped connection: the person signs in by hand.
  Future<String> recoverByEmail(
    String ticket,
    String password, {
    required bool rider,
  }) async {
    _clear();
    final role = rider ? 'RIDER' : 'CUSTOMER';
    final answer = await _explain(
      _requestNew(
        'auth/email/recovery',
        {'ticket': ticket, 'password': password, 'role': role},
        {'signIn': true, if (store != null) 'keepSignedIn': true},
      ),
      {
        400: tr('راجع كلمة المرور الجديدة. لو عدّى وقت طويل ابدأ من الأول.'),
        409: tr('مفيش حساب بالإيميل ده يترجع من هنا. كلّم الإدارة.'),
      },
    );
    if (answer == null) return '';
    final session = jsonObject(answer), phone = text(session['phone']);
    try {
      await _open(session, role);
    } on ApiException {
      // Saved all the same: never answered as a failure, which would send the person back to a used-up step.
    }
    return phone;
  }

  /// The client ID the phone asks Google with; null while Google sign-in is off. When the service cannot be reached
  /// it is null too, or the problem itself when the person has to know it ([orThrow]).
  Future<String?> googleClientId({bool orThrow = false}) async {
    try {
      final options = jsonObject(
        await _request(
          'GET',
          'auth/google/options',
          public: true,
          anySession: true,
        ),
      );
      final id = options['clientId'];
      return options['enabled'] == true && id is String && id.isNotEmpty
          ? id
          : null;
    } on ApiException {
      if (orThrow) rethrow;
      return null;
    }
  }

  /// Signs in with Google, or says which step is next (docs/production/GOOGLE_SIGN_IN.md).
  Future<GoogleAnswer> googleSignIn(
    String idToken, {
    required bool rider,
  }) async {
    _clear();
    final role = rider ? 'RIDER' : 'CUSTOMER';
    final answer = jsonObject(
      await _explain(
        _request(
          'POST',
          'auth/google',
          public: true,
          body: {
            'idToken': idToken,
            'role': role,
            if (store != null) 'keepSignedIn': true,
          },
        ),
        _googleRefusals,
      ),
    );
    return _googleAnswer(answer, idToken, rider: rider);
  }

  Future<GoogleAnswer> _googleAnswer(
    Json answer,
    String idToken, {
    required bool rider,
  }) async {
    switch (answer['next']) {
      case 'SIGNED_IN':
        await _open(answer, rider ? 'RIDER' : 'CUSTOMER');
        return const GoogleSignedIn();
      case 'SIGN_UP':
        final name = answer['name'];
        return GoogleNewAccount(
          text(answer['ticket']),
          text(answer['email']),
          name is String && name.trim().isNotEmpty ? name.trim() : null,
        );
      case 'EMAIL_CODE':
        return GoogleNeedsCode(text(answer['email']), idToken);
      default:
        throw ApiException(502, tr('استجابة غير صالحة من الخدمة.'));
    }
  }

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
        // The same refusal comes after a first try that was saved and whose answer was lost.
        {
          400: tr(
            'الكود أو الرقم غلط، أو الكود خلص وقته. يمكن حسابك اتفعّل خلاص، فجرّب تسجّل دخولك بكلمة المرور اللي اخترتها دلوقتي. لو منفعش، اطلب كود جديد من الإدارة.',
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

  /// [current], or a Google token from an account that has no password yet.
  Future<void> changePassword(
    String? current,
    String next, {
    String? googleToken,
  }) => _explain(
    _request(
      'POST',
      'auth/password',
      body: {
        'currentPassword': ?current,
        'googleToken': ?googleToken,
        'newPassword': next,
      },
    ),
    {
      400: googleToken == null
          ? tr('كلمة المرور الحالية غلط، أو الجديدة زي القديمة.')
          : tr('أكّد بنفس حساب جوجل اللي بتدخل بيه.'),
    },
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
  Future<void> deleteAccount(String? password, {String? googleToken}) async {
    await _explain(
      _request(
        'POST',
        'auth/account/deletion',
        body: {
          'password': ?password,
          'googleToken': ?googleToken,
          'confirm': 'DELETE',
        },
      ),
      {
        400: googleToken == null
            ? tr('كلمة المرور غلط.')
            : tr('أكّد بنفس حساب جوجل اللي بتدخل بيه.'),
        403: tr('الحساب ده بيتقفل من الإدارة. كلّم الدعم.'),
        409: tr('لسه عندك طلبات مفتوحة أو فلوس مع طيارك. خلّصها الأول.'),
      },
    );
    // The service already ended every session; this forgets this one here, and any stored sign-in.
    await logout();
  }
}
