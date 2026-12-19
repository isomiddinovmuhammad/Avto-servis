# AvtoServis — umumiy baza bilan (Vercel + Upstash Redis)

Endi hisoblar va bandlovlar **serverdagi bazada** saqlanadi: istalgan telefon yoki kompyuterdan kirgan mijoz va administrator bir xil ma'lumotni ko'radi, band qilingan vaqt hammaga band ko'rinadi.

## Fayllar
- `index.html` — sayt (interfeys)
- `api/index.js` — server qismi (Vercel serverless funksiyasi)
- `package.json` — loyiha sozlamasi

## 1-qadam. GitHubga yuklash
1. Repozitoriyda eski `index.html` ni o'chiring.
2. Shu uchta narsani repozitoriyning **asosiy (root) papkasiga** yuklang: `index.html`, `package.json` va `api` papkasi (ichida `index.js`).
   GitHubda: "Add file → Upload files" va papkani sudrab tashlang.
3. "Commit changes" ni bosing.

## 2-qadam. Baza (Upstash Redis) ni ulash
1. Vercelda loyihangizni oching → yuqoridagi **Storage** bo'limi (yoki **Marketplace**).
2. **Upstash** → **Redis** ni tanlab, bepul (Free) rejada yarating. Region: Frankfurt (Yevropa) yaxshi.
3. "Connect to Project" orqali `avto-servis` loyihasiga ulang.
   Vercel muhit o'zgaruvchilarini o'zi qo'shadi (`KV_REST_API_URL`, `KV_REST_API_TOKEN`).

## 3-qadam. Administrator paroli
1. Vercel → Settings → **Environment Variables** → yangi o'zgaruvchi:
   `ADMIN_PASSWORD` = o'zingiz o'ylab topgan murakkab parol (kamida 10 belgi).
2. **Birinchi marta saytga kirishdan oldin** qo'ying. Qo'ymasangiz, administrator paroli standart `admin123` bo'lib qoladi (xavfli).
3. Deployments → oxirgi deploy → **Redeploy** (o'zgaruvchilar qayta joylashdan keyin kuchga kiradi).

Administrator logini: `admin`.

## 4-qadam. Tekshirish
1. Saytni oching, ro'yxatdan o'ting va vaqtga yoziling.
2. Boshqa telefondan (yoki boshqa brauzerdan) administrator sifatida kiring: mijoz va bandlov ko'rinadi.

## SMS (ixtiyoriy)
SMS yuborish uchun Eskiz.uz hisobi kerak. Vercel → Environment Variables:
- `ESKIZ_EMAIL` — Eskiz login (email)
- `ESKIZ_PASSWORD` — Eskiz paroli
- `ESKIZ_FROM` — jo'natuvchi nomi (odatda `4546`)
- `SMS_TEMPLATE` — Eskizda tasdiqlangan matn, masalan: `AvtoServis: {date} soat {time} ga yozilishingiz tasdiqlandi. Bandlov N{id}.`

O'zgaruvchilarni qo'shgach Redeploy qiling. Sozlanmasa, sayt tasdiq xabarini faqat ekranda ko'rsatadi (bandlov baribir saqlanadi). Eskiz tasdiqlanmagan matnni rad etadi.

## Himoya (qisqacha)
- Parollar serverda `scrypt` bilan shifrlanadi (brauzerda emas); sessiya 7 kun.
- Bandlik tekshiruvi serverda va bitta amalda bajariladi: ikki kishi bir vaqtga yozila olmaydi.
- Noto'g'ri parolga limit (1 daqiqada 5 urinish), ro'yxatdan o'tishga limit (IP bo'yicha soatiga 10), bir mijozda ko'pi bilan 5 ta kutilayotgan bandlov.
- Mijoz boshqa mijozning ma'lumotini ko'ra olmaydi; administrator amallari faqat administrator sessiyasi bilan ishlaydi.

## Muammolar
- **"Baza ulanmagan"** — Upstash Redis loyihaga ulanmagan yoki Redeploy qilinmagan.
- **"Server bilan aloqa yo'q"** — `index.html` kompyuterda ikki marta bosib ochilgan. Server qismi (`/api`) faqat Vercelda ishlaydi, saytni Vercel havolasidan oching.
- **Administrator parolini unutdingiz** — Upstash panelida (Data Browser) `users` hash'idan `admin` maydonini o'chiring; keyingi so'rovda u `ADMIN_PASSWORD` bilan qayta yaratiladi.
- Brauzerdagi eski (avvalgi versiya) hisoblar va bandlovlar yangi bazaga ko'chmaydi.
