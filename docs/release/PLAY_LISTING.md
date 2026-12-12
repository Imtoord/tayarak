# Google Play listing — Tayarak 1.0.0

**DRAFT for the owner.** Text for the Play Console store listing of both apps. Arabic (ar, the default listing language) first, then English (en-US). Truthful by rule: it describes only what is built, and says that services open area by area. Personal rides are not mentioned (off until D18). Character counts were checked with `len()` in Python on 12 December 2026 (Play counts characters, not bytes).

Placeholders to fill: `[support email]`, `[website]`, `[privacy URL]` (the published `/privacy`), `[deletion URL]` (`/delete-account`), `[company name and address]`. A Play listing needs a contact email; a phone and website are optional.

## 1. Customer app — `com.tayarak.customer`

### Arabic (default)

| Field | Text | Count / limit |
|---|---|---|
| App name | طيارك - توصيل من أي محل | 23 / 30 |
| Short description | اطلب من أكتر من محل في طلب واحد، وادفع كاش لما الطلب يوصلك. | 59 / 80 |

**Full description** (1,119 / 4,000):

```
طيارك بيوصّلك طلباتك من محلات منطقتك، والدفع كاش للمندوب لما الطلب يوصل.

اطلب من أكتر من محل في طلب واحد
• اختار من المطاعم والبقالة والمخابز ومحلات منطقتك، وحط في السلة من أكتر من محل مرة واحدة.
• المقاسات والإضافات بسعرها قدامك، والسعر اللي بتشوفه قبل التأكيد هو اللي بتدفعه.
• رسوم التوصيل بتتحسب على الطريق الفعلي حسب المركبة اللي تختارها، وبتظهرلك قبل ما تأكد.
• لو محل ناقصه حاجة، مش بتدفع تمنها، وأي بديل أغلى مش بيتعمل غير بموافقتك.

تابع طلبك
• حالة كل محل في طلبك لوحده: قبل، بيجهّز، جاهز، المندوب استلم.
• شوف المندوب على الخريطة وهو جايلك.
• كلّم المندوب أو المحل من جوه التطبيق.

اطلب أي حاجة
• اكتب اللي محتاجه من أي محل في منطقتك، والمندوب يشتريه ويصوّرلك الفاتورة، وتدفع قيمة الفاتورة والتوصيل كاش.

توصيل طرد
• ابعت طرد لحد تاني في منطقتك، والمستلم ياخده بكود من 4 أرقام.

الخدمات بتفتح منطقة منطقة، والتطبيق بيقولك إيه المتاح عندك.

مريح ومضمون
• الدفع كاش عند الاستلام بس، من غير كروت ولا دفع مقدم.
• تقدر تلغي ببلاش قبل ما المندوب يستلم البضاعة.
• إرجاع خلال 48 ساعة من الاستلام حسب السياسة.
• قيّم المحل والمندوب بعد الاستلام.
• عربي وإنجليزي.
• مفيش إعلانات.

الأدوية ومنتجات الصيدليات مش متاحة.
```

**What's new in 1.0.0** (≤500):

```
أول إصدار من طيارك: اطلب من أكتر من محل في طلب واحد، تابع المندوب على الخريطة، كلّم المندوب والمحل، والدفع كاش عند الاستلام. «اطلب أي حاجة» و«توصيل طرد» في المناطق اللي فتحت فيها.
```

### English

| Field | Text | Count / limit |
|---|---|---|
| App name | Tayarak - Local Delivery | 24 / 30 |
| Short description | Order from several local shops in one order and pay cash on delivery. | 69 / 80 |

**Full description** (1,374 / 4,000):

```
Tayarak delivers from the shops in your area, and you pay the Rider in cash when your order arrives.

Order from several shops at once
• Restaurants, groceries, bakeries and other local shops: fill one cart from several shops.
• Sizes and add-ons show their prices, and the price you see before you confirm is the price you pay.
• The delivery fee is worked out on the real road route for the vehicle you choose, and shown before you confirm.
• If a shop is missing an item you do not pay for it, and a pricier replacement needs your OK.

Follow your order
• See each shop's status: accepted, preparing, ready, picked up.
• Watch your Rider on the map on the way to you.
• Chat with the Rider or the shop in the app.

Order anything
• Write what you need from any shop in your area. A Rider buys it, shows you the receipt photo, and you pay the receipt plus delivery in cash.

Send a parcel
• Send a parcel to someone in your area; they receive it with a 4-digit code.

Services open area by area, and the app shows what is available where you are.

Simple and clear
• Cash on delivery only: no cards, no prepayment.
• Cancel free of charge before the Rider picks up your goods.
• Returns within 48 hours of delivery, under the returns policy.
• Rate the shop and the Rider after delivery.
• Arabic and English.
• No ads.

Medicines and pharmacy products are not available.
```

**What's new in 1.0.0:**

```
First release of Tayarak: order from several shops in one order, follow your Rider on the map, chat with the Rider and the shop, and pay cash on delivery. "Order anything" and parcels where they are open.
```

### Settings in Play Console

| Item | Answer | Note |
|---|---|---|
| App or game | App | |
| Category | **Food & Drink** | Alternative: Shopping. Owner chooses |
| Tags | Food delivery, Grocery delivery | Pick from Play's list |
| Free or paid | Free | No in-app purchases |
| Contains ads | **No** | No ad SDK in the app |
| Contact email | `[support email]` | Required |
| Website | `[website]` | Optional |
| Privacy policy | `[privacy URL]` | Must be the **approved** text (D8), not today's draft |
| Account deletion URL | `[deletion URL]` | `/delete-account`; also in the app: «حسابي» ← «امسح حسابي» |
| Target audience | **18 and over** only | Not designed for children; counsel may raise it to 21 (age of majority) |
| App access | Sign-in needed: give Play reviewers a test customer account on the production API and a short note | During the pilot customer accounts are made by staff (D5) |
| Countries | Egypt only | |
| Government, financial features, health | None | No payments in the app; pharmacy is off |

## 2. Rider app — `com.tayarak.rider`

### Arabic (default)

| Field | Text | Count / limit |
|---|---|---|
| App name | طيارك المندوب | 13 / 30 |
| Short description | تطبيق مندوبي طيارك: استقبل الطلبات، وصّلها، وتابع كشف حسابك وعمولتك. | 68 / 80 |

**Full description** (760 / 4,000):

```
تطبيق طيارك المندوب للمندوبين المسجلين مع طيارك. الحساب بيتعمل بعد ما فريق طيارك يوافق على طلب انضمامك.

استقبل الطلبات
• شغّل «الاستقبال» لما تكون جاهز، وقفله وقت ما تحب.
• العروض بتوصلك حسب منطقتك ونوع مركبتك، وتقبل أو تسيب.
• موقعك بيتبعت بس وانت مشغّل الاستقبال، وفيه إشعار ظاهر طول الوقت.

وصّل خطوة بخطوة
• المحلات بالترتيب، وتفتح الطريق في تطبيق الخرايط.
• ادفع لكل محل قيمة البضاعة بالظبط وسجّلها، والمحل يأكد قبل ما يسلّمك.
• عند العميل حصّل المبلغ اللي التطبيق بيقولك عليه وسجّله.
• كلّم العميل أو المحل من جوه التطبيق.

حسابك واضح
• قيمة البضاعة منفصلة عن رسوم التوصيل، والعمولة على رسوم التوصيل بس.
• كشف أسبوعي أو شهري، تنسخه أو تنزّله.
• مؤشرات أدائك وتقييمك.

«اطلب أي حاجة» و«توصيل طرد» في المناطق اللي فتحت فيها.

عربي وإنجليزي. مفيش إعلانات.
```

**What's new in 1.0.0:**

```
أول إصدار من طيارك المندوب: عروض حسب منطقتك ومركبتك، خطوات التوصيل والدفع للمحلات، المحادثة، وكشف الحساب الأسبوعي والشهري.
```

### English

| Field | Text | Count / limit |
|---|---|---|
| App name | Tayarak Rider | 13 / 30 |
| Short description | For Tayarak Riders: take orders, deliver them, follow your statement. | 69 / 80 |

**Full description** (942 / 4,000):

```
Tayarak Rider is the app for Riders registered with Tayarak. Your account is made once the Tayarak team approves your request to join.

Take orders
• Switch "receiving orders" on when you are ready, and off whenever you like.
• Offers come by your area and vehicle; accept or leave them.
• Your location is sent only while receiving orders is on, with a notification shown the whole time.

Deliver step by step
• Shops in order, with directions in your maps app.
• Pay each shop the exact goods total and record it; the shop confirms before handing over.
• At the door, collect the amount the app shows and record it.
• Chat with the customer or the shop in the app.

Clear money
• Goods value is kept apart from the delivery fee, and commission is on the delivery fee only.
• Weekly or monthly statement you can copy or download.
• Your performance and rating.

"Order anything" and parcels where they are open.

Arabic and English. No ads.
```

**What's new in 1.0.0:**

```
First release of Tayarak Rider: offers by area and vehicle, delivery steps with shop payments, chat, and weekly and monthly statements.
```

### Settings in Play Console

| Item | Answer | Note |
|---|---|---|
| Category | **Business** | Alternative: Maps & Navigation. Owner chooses |
| Contains ads | **No** | |
| Target audience | **18 and over** | |
| App access | Sign-in needed: a test Rider account and a note that the account is staff-made | |
| Foreground service declaration | **Location** (`FOREGROUND_SERVICE_LOCATION`): "shares the Rider's position with the dispatch service and the customer only while the Rider has switched receiving orders on; a notification is shown the whole time" | Play asks for a short video of the feature. No background location permission is requested |
| Location permission | Fine and coarse, while in use, through the foreground service | Same as above |
| Notifications | `POST_NOTIFICATIONS` for offers and order notices | Android 13+ asks once |
| Countries | Egypt only | |

## 3. Screenshot shot list

Play needs 2–8 phone screenshots per language (minimum side 320 px, maximum 3840 px, 16:9 or 9:16 recommended), a 512 × 512 icon and a 1024 × 500 feature graphic. Take them from the release build against staging, **synthetic data only**, Arabic first, then the same set in English. Show only services open in the launch region: drop the "order anything" and parcel shots if they are not open there at launch. Never show a real customer's name, phone or address; never show the ride tile as available.

**Customer app (in this order):**

1. Home: region at the top, «تسوّق حسب القسم» categories and «مميز» featured shops.
2. A shop: menu sections, a product with «من …» price.
3. The product sheet with size chips and add-ons and the live price.
4. The cart with items from two shops, each shop's subtotal.
5. Checkout: vehicle choice, delivery fee, cash on delivery, cancellation note.
6. Order tracking: per-shop status timeline and the Rider on the map.
7. Chat with the Rider (synthetic messages, with the "support may review" note visible).
8. "Order anything" request with the receipt photo (only if open), or "My orders" with a return request.

Caption overlay (optional, one line each): «من أكتر من محل في طلب واحد» / «السعر قدامك قبل ما تأكد» / «تابع المندوب على الخريطة» / «الدفع كاش عند الاستلام».

**Rider app (in this order):**

1. Home with «الاستقبال» on and the location notification visible.
2. An offer card: shops, distance, the Rider's share.
3. The trip: stops in order with the map.
4. Paying a shop: exact goods total and the record button.
5. At the door: amount to collect.
6. Weekly statement: goods, fees, commission kept apart.
7. Chat with the customer.
8. A parcel step with the code field (only if parcels are open).

**Graphics:** the icon is the working mark from `scripts/app-icons.py` until the approved logo exists (BRAND.md); the owner decides whether to publish with the working mark. The feature graphic needs the logo.

## 4. Content rating (IARC questionnaire)

Category: **"All other app types"** (not a game, not social, not a news app). Answers are the same for both apps.

| Question | Answer | Reason |
|---|---|---|
| Violence, blood, gore | No | |
| Fear, horror | No | |
| Sexuality, nudity | No | |
| Profanity or crude humour | No | Chat is between order parties only; report and block exist |
| Controlled substances (drugs, alcohol, tobacco) — references or sale | **No** | Alcohol, tobacco and drugs are forbidden in "order anything" and parcels and are not shop categories. If a shop lists tobacco, the answer changes: owner to confirm no shop sells tobacco |
| Gambling, simulated gambling | No | |
| Users can interact or exchange content | **Yes** | Order chat between customer, Rider and shop, moderated (report, block, staff hold) |
| Shares the user's location with other users | **Yes** | The customer sees the Rider's position during delivery; the Rider sees the delivery address |
| Digital purchases | No | No in-app purchases |
| Unrestricted internet access | No | |

Expected result: a general rating with the interactive elements "Users Interact" and "Shares Location". The rating itself is issued by IARC, not chosen.

## 5. Before the first upload (owner)

- [ ] Play developer account (D6: company account recommended). A personal account created after November 2023 must run a closed test with at least 12 testers for 14 days before production access.
- [ ] Upload key made and kept by the owner (ANDROID_RELEASE.md); Play App Signing on.
- [ ] Version raised to `1.0.0+N` in both `pubspec.yaml` files (today customer `0.1.0+3`, Rider `0.1.0+1`).
- [ ] Release bundles built with the production `API_BASE_URL` and `LEGAL_BASE_URL` (a production server is D1).
- [ ] Privacy policy and terms approved and published (D8); Data safety form filled from [DATA_SAFETY.md](DATA_SAFETY.md).
- [ ] Reviewer test accounts on the production API.
