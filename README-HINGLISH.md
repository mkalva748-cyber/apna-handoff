# Apna Handoff — apna khud ka software

## Kya hai ye
Tere saare Muse accounts (5-6) ek hi app me. Left side account list,
ek click me switch, dobara login nahi. Right side Handoff Package panel:
jis video par limit aayi, sirf usi last video ka kaam bharo — instructions,
changes, script/workflow, reference images, voice sample, ruki video/last
frame — package banao, dusre account me switch karke nayi chat me text
bhar do. **Send tum khud dabaaoge, auto-send band hai.**

Ye kisi aur ke software ki copy nahi hai — scratch se bana hai, sirf
Electron framework use hua hai. Password/cookie app save nahi karta:
login app ke andar Muse page par hota hai, har account ka session alag.

## GitHub par build kaise hoga (PC par bade tools nahi chahiye)
1. GitHub par **naya repo** banao (naam kuch bhi, jaise `apna-handoff`).
   Public ya private, dono chalega.
2. Is folder ki saari files us repo me daalo. Asaan tareeka: repo page par
   **Add file → Upload files**, phir folder ke andar ki files kheench kar
   chhodo. Dhyaan do: `.github/workflows/build-windows.yml` wali file bhi
   jani chahiye — upload me `.github` folder dikhe to use bhi kheenchna,
   na dikhe to repo me **Add file → Create new file** karke naam
   `.github/workflows/build-windows.yml` likho aur us file ka text
   copy-paste kar do.
3. Repo ke **Actions** tab me jao. Pehli baar "I understand my workflows,
   enable them" jaisa button aaye to dabaa do.
4. Left list me **Build Windows Handoff Test** chuno → **Run workflow** →
   hara wala **Run workflow** button.
5. Build chalne do (kuch minute). Hara tick aa jaye to usi run ko kholo,
   neeche **Artifacts** me `apna-handoff-windows` milega — download karo,
   zip kholo, andar `.exe` hai.
6. `.exe` install karo. Windows SmartScreen warning de to
   **More info → Run anyway** (ye apna bana software hai, sign nahi hai
   isliye warning aati hai).

## Pehla test (sirf 2 spare accounts se)
Main account bilkul mat daalna pehle test me.
1. App kholo, left side naam likh kar 2 account jodo (Muse 1, Muse 2).
2. Dono me ek-ek karke login karo. Switch karke dekho — dobara login
   nahi mangna chahiye.
3. Right panel me dummy package bharo: topic, instructions, ek reference
   photo, ek voice sample chuno.
4. **Package banao** → text dekh lo.
5. **Folder save karo** → folder chuno, package folder khulna chahiye,
   andar `handoff.txt` + chuni files honi chahiye.
6. Upar dusra account chuna ho, phir **Switch + Paste karo**.
7. Dekho: dusre account me nayi chat khuli? Text chat box me bhara?
   Files package folder se haath se attach karo.
8. Sab sahi lage tab Send dabao. Galat lage to screenshot bhej do,
   wahi se fix hoga.

## Sach wala hissa — kya test NAHI hua
- Windows `.exe` build yahan test nahi hua (ye Linux machine hai).
  Pehla GitHub build hi asal test hai; fail ho to fail step ka
  screenshot/text bhejna, fix kar dunga.
- Muse ka login app ke andar (webview me) chalega ya nahi — ye bhi
  pehle test me pata chalega.
- "Nayi chat" button khud dabna aur text apne aap bharna generic
  tareeke se hai, Muse page par test nahi hua. Na chale to text copy
  ho jata hai — nayi chat khol kar Ctrl+V kar lena, kaam nahi rukega.
- Files apne aap attach nahi hoti (browser iski ijazat nahi deta).
  Package folder se haath se attach karni hongi.
- Package abhi haath se bharna hai (pakka wala v1). Chat khud padh kar
  package banane wala auto hissa baad me judega, uski jagah taiyaar hai.
- Same character/voice ki guarantee nahi — reference photo + voice
  sample jaane se farak kam hoga. Video beech se resume nahi hogi,
  nayi banegi, scene wahi se aage badhega.
- Ye limit nahi todta, sirf kaam dusre account me le jaata hai.
  Accounts par ban ka risk phir bhi rahega — isliye spare se test.

## Test jo yahan pass hue
`npm test` — package text ke 6 test, sab pass. Saari JS files ki
syntax check bhi pass.

## v2 (0.2.0) — Auto Handoff + In-app Update

- **Auto Handoff ON** ho to har account (background wala bhi) har 6 second
  check hota hai. "You've reached your weekly video generation limit" jaisa
  limit message dikhte hi software khud: last video ki chat padhta hai,
  package banata hai (reference photo mile to download karke save karta hai),
  dusre khali account me jata hai, nayi chat kholta hai, package bharta hai.
- **Auto-send ON** (default) ho to Send bhi khud dabta hai. OFF karne par
  text bhar kar ruk jata hai. Dono toggle left side bade saaf dikhte hain.
- Har account card par **OK / LIMIT** badge aur page par dikhne wala asli
  usage text (mile to) dikhta hai. Number khud nahi banaya jata.
- **Activity log** me sab dikhta hai: kab limit aaya, package bana, dusre
  account gaya, send hua ya kahan atka (wajah ke saath).
- **In-app update:** naya version GitHub Release me aate hi app khud check
  karke download kar leta hai (shuru me + har 6 ghante, ya "Update check
  karo" button). "Update lagao" dabane par app restart hokar naya version
  khulta hai. **Update ke baad bhi login aur accounts bane rahenge** —
  dobara login nahi karna padega, kyunki login app ke userData me rehta
  hai, update sirf app ki files badalta hai.
- Dhyaan: v1 se v2 par pehli baar haath se install karna padega (v1 me
  updater nahi tha). Uske baad ke saare update app ke andar hi honge.
  Install karte time purana version uninstall mat karna — upar se install
  karne se login bane rahenge.
- PC + app chalu ho to user online na ho tab bhi auto handoff chalega.
  App band ho ya PC sleep par ho to nahi chalega.
- Manual package backup ke roop me right side neeche band (collapsible) hai.

## v3 (0.3.0) — Saaf package + photo/video attach

Asli test me package me purani baatein aur kachra gaya, photo attach nahi
hui. v3 me:
- **Sirf last video:** limit message se peeche jaakar user ke us video wale
  pehle instruction se package shuru hota hai, usse pehle ki baatein kat
  jati hain. "You:"/"Muse:"/"See more" jaisa UI kachra saaf hota hai.
  Package chhota aur hisso me hai: Topic, Changes, Script (poora, limit ke
  baad bana ho tab bhi), Plan, Kahan ruki, Attach hui files.
- **Photo/video/audio apne aap:** chat ki reference photo, ruki video ka
  last frame (aur ho sake to video file), voice sample — page ke andar hi
  uthakar package folder me save hote hain aur dusre account ki nayi chat
  me attach kiye jate hain (file input / drop / paste, jo chale).
- **Auto-send** tabhi hota hai jab attach ho jaye ya koshish log ho jaye.
  Package text me likha hota hai kaunsi files attach hui, kaunsi nahi.
- Attach fail ho to Activity log me wajah dikhti hai aur right side
  **"Package folder kholo"** button se folder khol kar files haath se
  attach kar sakte ho.
