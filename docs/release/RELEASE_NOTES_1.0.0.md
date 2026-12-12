# طيارك 1.0.0 — ملاحظات الإصدار | Tayarak 1.0.0 — release notes

**DRAFT for the owner.** Content of `main` at 1d8dd51 (12 December 2026, PRs up to #198). 1.0.0 is not released: the version in both `pubspec.yaml` files is still `0.1.0`, there is no production server, and nothing has been uploaded to Google Play. Every feature below was verified locally (full strict local CI on each merged commit), **not** on GitHub CI.

---

## العربي

### إيه اللي في 1.0.0

**تطبيق العميل (أندرويد)**
- طلب واحد من أكتر من محل، والدفع كاش عند الاستلام. السعر ورسوم التوصيل (على الطريق الفعلي وحسب المركبة) بيظهروا قبل التأكيد.
- الرئيسية: أقسام المنتجات، المحلات المميزة، «شُفتها قريب» على الموبايل بس.
- بحث بالعربي، المفضلة، إعادة الطلب، المقاسات والإضافات بسعرها.
- متابعة كل محل في الطلب، والمندوب على الخريطة، والمحادثة مع المندوب والمحل.
- الإلغاء ببلاش قبل الاستلام، وطلب إلغاء من الدعم بعده، والإرجاع خلال 48 ساعة، والتقييم خلال 7 أيام.
- «اطلب أي حاجة» و«توصيل طرد» في المناطق اللي تتفتح فيها.
- عربي وإنجليزي، ومسح الحساب من التطبيق ومن الويب.

**تطبيق المندوب (أندرويد)**
- الاستقبال (الموقع بيتبعت بس وهو شغّال، بإشعار ظاهر)، العروض، خطوات التوصيل، الدفع للمحلات وتأكيدهم، التحصيل.
- كشف أسبوعي (من السبت) أو شهري، نسخه أو تنزيله، العمولة على رسوم التوصيل بس، ومؤشرات الأداء.
- خطوات «اطلب أي حاجة» (صورة الفاتورة) والطرود (الكود).

**بوابة المحلات والإدارة (ويب)**
- المحل: الطلبات، تأكيد دفع المندوب قبل التسليم، الكتالوج والأقسام واستيراد CSV والمقاسات والإضافات، المواعيد، المرتجعات، تقارير المبيعات.
- الإدارة: المناطق وحدودها، التسعير والعمولة، مكتب التوزيع، الطلبات، الدعم والمحادثات، المالية والكشوف ومراجعة الشخصين، الطرود، «اطلب أي حاجة»، صفوف الرئيسية، تشغيل الخدمات لكل منطقة، الصحة، النسخ الاحتياطية، سجل التدقيق.
- عربي وإنجليزي، فاتح وغامق.

### إيه اللي مقفول افتراضيًا وليه

| الخدمة | مقفولة لحد | الإعداد |
|---|---|---|
| الطلبات الحقيقية كلها | المالك يحدد منطقة الإطلاق (D3) ومبالغ التسعير والعمولة وحد الطلب (D4 مع المحاسب) | `LIVE_COD_REGIONS` |
| «اطلب أي حاجة» | يتفتح منطقة منطقة (D19 اتقرر) | `ANYTHING_ORDERS_REGIONS` |
| توصيل الطرود | المالك يحدد منطقة، والمحامي يراجع صياغة المسؤولية (D17) | `PARCEL_REGIONS` |
| مشوار شخصي | ترخيص نقل الركاب والتأمين (D18) | `LIVE_RIDE_REGIONS` |
| الصيدليات والأدوية | مراجعة قانونية ومهنية | — |
| الخصومات، الإحالة، الطلبات المجدولة | قرار المالك: مش في المرحلة التجريبية (D12، D13، D15) | `PROMOTIONS_ACCOUNTING_APPROVED`، `REFERRAL_REWARDS_APPROVED` |
| المحادثة في الطلبات الحقيقية، صندوق الدعم | ممكن تتفتح (D7 اتقرر)؛ المحامي يأكد نص «الدعم ممكن يراجع المحادثات» | `LIVE_CHAT_ENABLED`، `CHAT_STAFF_INBOX_ENABLED`، `SUPPORT_DESK_ENABLED` |
| الإشعارات (FCM) | إعدادات Firebase في النسخة و`PUSH_PROVIDER=fcm` على السيرفر | PUSH.md |
| التسجيل برسالة SMS | مزوّد SMS (D5)؛ الحسابات بيعملها الموظفين | `CUSTOMER_STAFF_ONBOARDING` |

### حدود معروفة
- **مفيش iOS:** محتاج جهاز Mac وحساب Apple Developer.
- **Staging بس:** سيرفر تجربة واحد على AWS (t3.small، ستوكهولم). مفيش سيرفر إنتاج ولا دومين (D1).
- **الطرق (OSRM)** بتغطي منطقة التجربة بس (مستطيل حوالين ديروط، أسيوط). خريطة مصر كلها محتاجة رامات أكتر.
- **مفيش مزوّد SMS** لسه.
- **GitHub CI متوقف بسبب الفوترة:** كل التحقق محلي على نفس الكوميت.
- خطة AWS المجانية مانعة: تكبير السيرفر لـ t3.medium، وباكت S3 للنسخة الاحتياطية برا السيرفر، وأوامر SSM.
- اتجرب على المحاكي بس، مش على موبايلات حقيقية؛ والإشعارات ماتجربتش مع Google.
- الأيقونة علامة مؤقتة لحد ما اللوجو يتعمل.
- إرجاع الفلوس للعميل بعد الإرجاع، وتعويض المندوب عن بضاعة اترفضت في «اطلب أي حاجة»: إجراءات دعم، مش متبنية في الحسابات.

---

## English

### What 1.0.0 contains

**Customer app (Android)**
- One order from several shops, cash on delivery. Price and delivery fee (real road route, by vehicle) shown before confirming.
- Home: product categories, featured shops, "recently viewed" on the phone only.
- Arabic search, favourites, reorder, sizes and add-ons with their own prices.
- Per-shop progress, the Rider on the map, chat with the Rider and the shop.
- Free cancellation before pickup, a support request after it, returns within 48 hours, ratings within 7 days.
- "Order anything" and parcels where they are opened.
- Arabic and English; account deletion in the app and on the web.

**Rider app (Android)**
- Receiving orders (position sent only while on, with a visible notification), offers, delivery steps, shop payments and their confirmation, collection.
- Weekly (from Saturday) or monthly statement, copied or downloaded; commission on the delivery fee only; performance indicators.
- "Order anything" steps (receipt photo) and parcel steps (code).

**Shop and staff portal (web)**
- Shops: orders, confirming the Rider's payment before handover, catalogue, sections, CSV import, sizes and add-ons, hours, returns, sales reports.
- Staff: regions and boundaries, pricing and commission, dispatch desk, orders, support and chats, finance, statements and two-person approval, parcels, "order anything", home rows, per-region service switches, health, backups, audit log.
- Arabic and English, light and dark.

### Off by default, and why

| Service | Off until | Setting |
|---|---|---|
| All real orders | The owner names the launch region (D3) and the fee, commission and order-cap amounts (D4, with the accountant) | `LIVE_COD_REGIONS` |
| "Order anything" | Opened region by region (D19 decided) | `ANYTHING_ORDERS_REGIONS` |
| Parcels | The owner names a region; counsel reads the liability wording (D17) | `PARCEL_REGIONS` |
| Personal rides | Passenger transport licence and insurance (D18) | `LIVE_RIDE_REGIONS` |
| Pharmacy and medicines | Legal and professional review | — |
| Discounts, referrals, scheduled orders | Owner decision: not in the pilot (D12, D13, D15) | `PROMOTIONS_ACCOUNTING_APPROVED`, `REFERRAL_REWARDS_APPROVED` |
| Real-order chat, staff inbox, support desk | May be turned on (D7 decided); counsel confirms "support may read chats" | `LIVE_CHAT_ENABLED`, `CHAT_STAFF_INBOX_ENABLED`, `SUPPORT_DESK_ENABLED` |
| Push (FCM) | Firebase flags in the build and `PUSH_PROVIDER=fcm` on the server | PUSH.md |
| SMS sign-up | An SMS provider (D5); staff make accounts | `CUSTOMER_STAFF_ONBOARDING` |

### Known limits
- **No iOS:** needs a Mac and an Apple Developer account.
- **Staging only:** one AWS test server (t3.small, Stockholm). No production server or domain (D1).
- **Routing (OSRM)** covers only the pilot area (a box around Dairut, Assiut). A full Egypt graph needs more memory.
- **No SMS provider** yet.
- **GitHub CI is blocked by billing:** every check is local, on the exact commit.
- The AWS free plan blocks: resizing the server to t3.medium, an S3 bucket for off-site backups, and SSM Run Command.
- Tested on the emulator, not on real phones; push not yet tried against Google.
- The icon is a working mark until the logo exists.
- Paying a customer back after a return, and paying a Rider back for refused "order anything" goods, are support procedures, not built into the ledger.
