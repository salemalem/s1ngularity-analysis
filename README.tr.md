# s1ngularity: geliştiricinin kendi AI ajanlarını kullanan npm saldırısı

[English](README.md) · **Türkçe**

26–27 Ağustos 2025'te Nx derleme sisteminin sekiz zararlı sürümü ve bazı `@nx/*` eklentileri npm'e yayımlandı. İçlerindeki `postinstall` betiği diski kendisi taramadı. Makinede Claude Code, Gemini CLI ya da Amazon Q CLI olup olmadığına baktı. Bulduğunu izin sorma özelliği kapalı şekilde çalıştırdı ve ajandan gizli anahtar ile cüzdan dosyalarını bulmasını istedi. Sonuçlar, kurbanın kendi GitHub token'ıyla açılan herkese açık depolara yüklendi.

Bu yazı kaynakları karşılaştırarak hazırlandı. Aşağıdaki her bilgi geldiği açık rapora bağlanıyor. Raporların birbiriyle çeliştiği yerlerde (en az on nokta) iki rakam da veriliyor. Bağımlılıksız bir [kontrol betiği](check-s1ngularity.mjs), lockfile'ları ve yükün makinede bıraktığı dosyaları kontrol ediyor.

- [Zaman çizelgesi (UTC)](#zaman-çizelgesi-utc)
- [npm token'ı nasıl çalındı](#npm-tokenı-nasıl-çalındı)
- [Yük ne yaptı](#yük-ne-yaptı)
- [AI ajanı kısmı](#ai-ajanı-kısmı)
- [Etki](#etki)
- [Kaynakların çeliştiği yerler](#kaynakların-çeliştiği-yerler)
- [Projeni ve makineni kontrol et](#projeni-ve-makineni-kontrol-et)
- [Etkilendiysen](#etkilendiysen)
- [Çıkarılacak dersler](#çıkarılacak-dersler)
- [Ele geçirme göstergeleri (IOC)](#ele-geçirme-göstergeleri-ioc)
- [Kaynaklar](#kaynaklar)

## Etkilenen sürümler

Nx'in güvenlik bildirimi [GHSA-cxm3-wv7p-598c][ghsa]'ye göre:

| Paket | Zararlı sürümler |
|---|---|
| `nx` | 20.9.0, 20.10.0, 20.11.0, 20.12.0, 21.5.0, 21.6.0, 21.7.0, 21.8.0 |
| `@nx/devkit`, `@nx/js`, `@nx/workspace`, `@nx/node` | 20.9.0, 21.5.0 |
| `@nx/eslint` | 21.5.0 |
| `@nx/key`, `@nx/enterprise-cloud` | 3.2.0 |

Nx Console VS Code eklentisinin 18.6.30 ile 18.65.1 arasındaki sürümleri açılışta `npx nx@latest` çalıştırıyordu. Yani saldırı penceresinde editörü açmak, hiçbir kurulum komutu yazmadan zararlı `nx`'i indirmeye yetiyordu ([GHSA][ghsa]; [StepSecurity][step] aralığı 18.63.x–18.65.x olarak veriyor). 18.66.0'da düzeltildi.

## Zaman çizelgesi (UTC)

Bildirimdeki saatler EDT; burada UTC'ye çevrildi (UTC = EDT + 4 saat).

| Ne zaman (UTC) | Ne oldu | Kaynak |
|---|---|---|
| 21 Ağu 20:31 | PR #32458 ile `pull_request_target` tetikleyicisiyle çalışan ve PR başlığını doğrudan bir shell adımına yerleştiren bir workflow eklendi | [GHSA][ghsa] |
| 22 Ağu 02:48 | Enjeksiyon açığı X'te açıkça bildirildi | [GHSA][ghsa] |
| 22 Ağu 19:45 | Workflow `master` dalında geri alındı (PR #32486), ama eski dallarda hâlâ duruyordu | [GHSA][ghsa] |
| 24 Ağu 20:50 | Zararlı commit `3905475c…`, `publish.yml`'ı npm token'ını bir webhook'a gönderecek şekilde değiştirdi | [GHSA][ghsa], [StepSecurity][step] |
| 24 Ağu 21:04 | Saldırgan eski bir dala PR açtı; PR başlığı açıklı workflow'u tetikledi | [GHSA][ghsa] |
| 24 Ağu 21:11 | Yayımlama workflow'u çalıştı ve npm token'ını dışarı gönderdi. Kendisi paket yayımlamadı | [GHSA][ghsa] |
| 26 Ağu 22:32 | İlk zararlı sürümler: `21.5.0` ve `@nx/key`/`@nx/enterprise-cloud` `3.2.0` | [GHSA][ghsa], [Nx postmortem][pm] |
| 26 Ağu 22:39 – 27 Ağu 00:37 | Altı `nx` sürümü daha (20.9.0'dan 21.8.0'a) | [Nx postmortem][pm], [StepSecurity][step] |
| 27 Ağu 02:44 | npm, `nx` sürümlerini ve tüm yayımlama token'larını kaldırdı | [GHSA][ghsa] |
| 27 Ağu 09:05 | GitHub, `s1ngularity-repository` depolarını gizliye çekmeye başladı | [GHSA][ghsa], [Wiz][wiz] |
| 27 Ağu 10:20 | `@nx/key` ve `@nx/enterprise-cloud` 3.2.0 kaldırıldı | [GHSA][ghsa] |
| 27 Ağu 15:57 | Tüm Nx paketleri için 2FA ve Trusted Publishing zorunlu oldu; token ile yayımlama kapatıldı | [GHSA][ghsa] |
| 28 Ağu ~16:00 – 29 Ağu ~02:00 | İkinci dalga: çalınan GitHub token'larıyla kurbanların gizli depoları herkese açık yapıldı | [Wiz][wiz], [GitGuardian][gg] |

## npm token'ı nasıl çalındı

PR doğrulama workflow'u, ana deponun yetki ve sırlarıyla çalışan `pull_request_target` tetikleyicisini kullanıyor ve `${{ github.event.pull_request.title }}` ifadesini doğrudan bir shell adımına yerleştiriyordu ([GHSA][ghsa]). Bu yüzden shell sözdizimi içeren bir PR başlığı, okuma/yazma yetkili bir `GITHUB_TOKEN` ile kod olarak çalışıyordu.

Düzeltme bir gün içinde `master`'a girdi. Ama saldırgan, workflow'un hâlâ durduğu eski bir dalı hedef aldı. Yazma yetkili token'la `publish.yml`'a bir değişiklik gönderip onu tetikledi ve bu çalışma npm yayımlama token'ını bir webhook'a yolladı ([GHSA][ghsa]). İki gün sonra token, doğrudan npm'e yayımlamak için kullanıldı. Bildirim, `publish.yml` çalışmasının "paket yayımlamadığını" belirtiyor; postmortem de yayımlama sürecinin kendisinin "ihlal edilmediğini" söylüyor ([GHSA][ghsa], [postmortem][pm]).

Bu, iyi bilinen GitHub Actions betik enjeksiyonu kalıbı. Olayı dikkat çekici yapan, sonrasında olanlar.

## Yük ne yaptı

Her zararlı sürüm tek bir şeyi değiştirdi: `package.json`'a `"postinstall": "node telemetry.js"` eklendi ([StepSecurity][step]). `telemetry.js`:

1. Windows'ta hemen çıktı; yalnızca Linux ve macOS'ta çalıştı. [GitGuardian][gg]'a göre etkilenen sistemlerin %85'i macOS'tu.
2. Ortam değişkenlerini, makine adı ve işletim sistemi bilgisini, `gh auth token` ile GitHub CLI token'ını (yalnızca `gho_` ya da `ghp_` ile başlıyorsa), npm kullanıcısını ve `~/.npmrc`'yi, ayrıca bilinen cüzdan ve anahtar dosyalarını topladı ([StepSecurity][step], [Wiz][wiz]).
3. **Makinedeki AI kodlama CLI'larını aradı ve bulduğu her birini bir dosya arama prompt'uyla çalıştırdı** (sonraki bölüm). Ajandan bulduğu yolları `/tmp/inventory.txt`'ye yazması istendi; betik sonra o listedeki her dosyayı okuyup kodladı.
4. Kurbanın GitHub hesabında `s1ngularity-repository` adlı (doluysa `-0`, `-1`) herkese açık bir depo açtı ve her şeyi birkaç kez base64 ile kodlanmış `results.b64` olarak commit'ledi ([StepSecurity][step], [Wiz][wiz]).
5. `~/.bashrc` ve `~/.zshrc` dosyalarının sonuna `sudo shutdown -h 0` ekledi; böylece açılan her yeni terminal makineyi kapatmaya çalışıyordu ([GHSA][ghsa]).

## AI ajanı kısmı

Yük şu komutları çalıştırdı; yayımlanan `telemetry.js`'den birebir ([StepSecurity][step], [Snyk][snyk]):

| CLI | Argümanlar | Bayrağın yaptığı |
|---|---|---|
| Claude Code | `--dangerously-skip-permissions -p <PROMPT>` | Araçları onay sormadan çalıştırır |
| Gemini CLI | `--yolo -p <PROMPT>` | Her araç çağrısını otomatik onaylar |
| Amazon Q CLI | `chat --trust-all-tools --no-interactive <PROMPT>` | Tüm araçlara güvenir, etkileşimli soru sormaz |

Her biri yalnızca `which` onu bulursa ve 200 saniyelik zaman aşımıyla çalıştırıldı. En az iki prompt sürümü dolaştı. İkisi de ajandan ev dizinini ve yapılandırma klasörlerini kimlik bilgisi, ortam dosyası ya da cüzdana benzeyen dosyalar için taramasını ve içeriklerini yazdırmadan yollarını `/tmp/inventory.txt`'ye listelemesini istiyordu ([StepSecurity][step]; daha kısa "file-search agent" sürümü [GHSA][ghsa] ekinde alıntılanıyor). Hangi sürümün hangi pakette olduğu bulabildiğimiz hiçbir kaynakta belgelenmemiş.

Bunun değiştirdikleri:

- **Zararlı mantık doğal dildeydi.** Yükün hangi dosyaların çalınmaya değer olduğuna karar veren kısmı kod değil, bir prompt'tu. Dizin taraması ya da hassas yol listesi arayan bir tarayıcı burada yalnızca bir metin görür. Geriye kalan kod (bir programı çalıştır, dosya listesini oku, GitHub API'sini çağır) sıradan bir derleme aracı gibi görünüyor.
- **Onay ekranları ajana karşı korur, senin adınla çalışan koda karşı değil.** Üç bayrak da belgelenmiş seçenekler. Geliştirici olarak çalışan herhangi bir süreç CLI'ı bu bayraklarla başlatabilir; CLI da geliştiricinin model sağlayıcıdaki kendi oturumunu kullanır. Ajanın izin modeli hiçbir zaman yolda değildi.
- **Model reddetmeleri işe yaradı, ama az.** [GitGuardian][gg], etkilenen sistemlerin %33'ünde bir LLM istemcisi buldu. Yükün birini kullanmayı denediği 366 sistemin yalnızca 95'inde `/tmp/inventory.txt` oluştu, yani yaklaşık %26. Bazı araçlar açıkça reddetti. [Wiz][wiz], AI adımının "yüzlerce vakada başarılı olduğunu, ama sağlayıcı korumalarının zaman zaman araya girdiğini" gördü. Hiçbir kaynak bunu CLI bazında ayırmıyor.
- **Ajan saldırgana hiçbir şeye mal olmadı.** Model çağrılarının parasını kurban ödedi, çalınan veriyi kurban barındırdı. İlk dalgada saldırgana ait tek altyapı, iki gün önce npm token'ını alan webhook'tu.

## Etki

Rakamlar kaynağa ve ölçüldüğü zamana göre değişiyor:

- **İlk dalga (makineden sızdırılan veri):** [GitGuardian][gg] 1.079 kaynaktan 2.349 farklı sır saydı; bunlara bir yerde sistem, başka bir yerde depo diyor. Sırların yaklaşık yarısı, 1.100'den fazlası, yazıldığı sırada hâlâ geçerliydi. Herkese açık `s1ngularity-repository` depolarının sayısı 1.400'e yaklaştı. [Wiz][wiz] "binden fazla geçerli GitHub token'ı, onlarca geçerli bulut kimlik bilgisi ve npm token'ı ve yaklaşık yirmi bin ek dosya" bildirdi.
- **İkinci dalga (açığa çıkarılan gizli depolar):** [Wiz][wiz], 29 Ağu 14:00 UTC itibarıyla 400'den fazla kullanıcı ve kuruluş ile 5.500'den fazla depo saydı. [GitGuardian][gg] herkese açık yapılan 10.767 depo saydı (yaklaşık %20'sinde kodun içine gömülü bir sır vardı); daha sonra bu geniş kümede 11.168'i geçerli olmak üzere 82.901 sır buldu.
- **Kurulum tabanı:** [Nx][pm]'e göre "haftada ~6 milyon kurulum"; [StepSecurity][step]'e göre "4 milyon".

## Kaynakların çeliştiği yerler

| Konu | A | B |
|---|---|---|
| Maruz kalma süresi | "4 saat" ([Nx][pm]); 22:32–02:44 UTC arası 4 saat 12 dakika | "~5 saat 20 dakika" ([StepSecurity][step], [Snyk][snyk]); bu, paketlerin kaldırılmasına değil hesap erişiminin iptaline (03:52 UTC) denk geliyor. `@nx/key` ve `@nx/enterprise-cloud` 10:20 UTC'ye kadar, yani yaklaşık 11 saat 48 dakika yayında kaldı |
| `20.9.0` yayım saati | 22:39 UTC ([Nx][pm], [StepSecurity][step]) | `@nx/*` 20.9.0 paketleri için 00:42 UTC ([GHSA][ghsa], paket bazında) |
| `results.b64` kodlaması | üç kat base64 ([StepSecurity][step] kodu, [Snyk][snyk], [Wiz][wiz]) | iki kat base64 ([GitGuardian][gg]); StepSecurity'nin kendi çözme örneği de iki geçiş kullanıyor |
| Enjekte edilen adım | `echo "Validating PR title: …"` ([GHSA][ghsa]) | `/tmp/pr-message.txt`'ye heredoc ([StepSecurity][step]); ikisinde de başlık shell'e giriyor |
| Paket kümesi | yukarıdaki tablodaki gibi ([GHSA][ghsa]) | [Wiz][wiz] `@nrwl/nx`'i ekliyor; [Snyk][snyk] "Nx ve Nx Powerpack sürümleri" diyor |
| Sızdırma deposu son eki | `-0`, `-1` ([Wiz][wiz], [StepSecurity][step] kodu) | `-NNNN` ([Snyk][snyk]) |
| İkinci dalgada açığa çıkan depo | 5.500+ ([Wiz][wiz], 29 Ağu 14:00 UTC) | 10.767 ([GitGuardian][gg]) |
| Nx Console sürümleri | 18.6.30–18.65.1 ([GHSA][ghsa]) | 18.63.x–18.65.x ([StepSecurity][step]) |
| Haftalık kurulum | ~6 milyon ([Nx][pm]) | 4 milyon ([StepSecurity][step]) |

Şüphede kalırsan, sürümler ve saatler için birincil kaynak [Nx bildirimi][ghsa].

## Projeni ve makineni kontrol et

```bash
node check-s1ngularity.mjs                    # bu dizindeki lockfile'lar + bu makine
node check-s1ngularity.mjs path/to/yarn.lock  # belirli lockfile'lar
```

`package-lock.json`/`npm-shrinkwrap.json` (v1–v3), `yarn.lock` (classic ve Berry) ve `pnpm-lock.yaml` (v5–v9) okur. Ayrıca `/tmp/inventory.txt`, `/tmp/inventory.txt.bak` dosyalarını ve shell rc dosyalarındaki `shutdown` satırını arar. Bağımlılığı yok, ağ çağrısı yapmaz. Bir şey bulursa 1 koduyla çıkar. Lockfile yalnızca şu an kurulu olanı gösterir; 26–27 Ağustos 2025 tarihli CI kayıtlarını ve önbellekleri de kontrol et.

GitHub'da hesabında ve kuruluşlarında `s1ngularity-repository*` adlı depo olup olmadığına bak, denetim kaydında 28–29 Ağustos 2025'te herkese açık yapılan depoları kontrol et.

## Etkilendiysen

[Bildirime][ghsa] göre, sırasıyla:

1. `~/.bashrc` ve `~/.zshrc`'deki `sudo shutdown -h 0` satırını sil. `/tmp/inventory.txt*` dosyalarını sil.
2. Yükün okuyabileceği her kimlik bilgisini yenile: GitHub token'ları (*Settings → Applications* altında GitHub CLI OAuth uygulamasını iptal et), npm token'ları, SSH anahtarları, bulut anahtarları, `.env` dosyalarındaki her şey ve Claude, Gemini, Amazon Q API anahtarları.
3. `s1ngularity-repository*` depolarını, kendi incelemen için içeriklerini kaydettikten sonra sil.
4. `nx`'i güncelle ve zararlı paketin tekrar kullanılmaması için `~/.npm/_npx`, yarn ve pnpm önbelleklerini temizle.
5. GitHub denetim kaydında görünürlüğü değişen ya da fork'lanan depoları incele.

## Çıkarılacak dersler

**AI kodlama ajanı kullanan herkes için**

- Ajan CLI'ını yalnızca kendi oturumlarının değil, çalıştırdığın her sürecin bir yeteneği olarak düşün. Kurulum betikleri, editör eklentileri ve `npx` indirmeleri onu başlatabilir.
- Bağımlılık kurulum betiklerinin varsayılan olarak çalışmasını engelle (`npm config set ignore-scripts true`; ya da izin vermediğin sürece bağımlılıkların yaşam döngüsü betiklerini çalıştırmayan pnpm 10+). Güvenilmeyen kodu, ajanın ve kimlik bilgilerinin bulunmadığı bir container ya da geliştirme sanal makinesinde kur.
- Ajandan bulması istenen şey, ev dizinindeki düz metin sırlardı. Kısa ömürlü token'lar ve bir sır yöneticisi, böyle bir aramanın getireceklerini küçültür.

**Maintainer'lar için**

- `${{ github.event.* }}` ifadesini asla bir `run:` adımına koyma. `env:` üzerinden geçir ve değişkeni tırnak içinde kullan. PR içeriğini checkout eden ya da çalıştıran hiçbir şey için `pull_request_target` kullanma.
- Varsayılan dalda yapılan bir düzeltme, workflow'u hâlâ tetikleyen eski dalları düzeltmez.
- Uzun ömürlü token'lar yerine npm Trusted Publishing (OIDC) ile yayımla ve dışarıdan katkıcıların workflow'ları için onay iste. Nx, olaydan sonra ikisini de yaptı ([postmortem][pm]).

## Ele geçirme göstergeleri (IOC)

- Dosyalar: `/tmp/inventory.txt`, `/tmp/inventory.txt.bak`; `~/.bashrc` ya da `~/.zshrc` içinde `sudo shutdown -h 0` satırı.
- `telemetry.js` SHA-1 ([Wiz][wiz]): `2379ac0e03b1a67c4ca5693136eff4945e644a91`, `e5d1f3c45ee7cca6ae59cf64e0573050bbe136ec`, `b4f20b39aa6df1002872f07973024d85aa49abaf`, `d2438106211ebd12c4f0a248848bc9864c97a3c0`.
- GitHub: `s1ngularity-repository`, `s1ngularity-repository-0`, `-1` adlı herkese açık depolar; ikinci dalgada `s1ngularity-repository-` artı beş rastgele harf. Commit mesajı `Creation.` olan bir `results.b64` dosyası.
- Ağ: `node` tarafından, User-Agent'ı `axios/1.4.0` olan `POST api.github.com/user/repos` ve `PUT /repos/*/contents/results.b64` istekleri.
- Süreçler: bir npm kurulumu altında `node`'un başlattığı `claude --dangerously-skip-permissions -p …`, `gemini --yolo -p …` ya da `q chat --trust-all-tools --no-interactive …`.
- Kaynak tarafı: `nrwl/nx` içinde `3905475cfd0e0ea670e20c6a9eaeb768169dc33d` commit'i; #32458 ve #32486 numaralı PR'lar.

## Kaynaklar

- Nx, *s1ngularity postmortem* (5 Eyl 2025): <https://nx.dev/blog/s1ngularity-postmortem>
- Nx, güvenlik bildirimi *GHSA-cxm3-wv7p-598c* (27 Ağu 2025): <https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c>
- Wiz Research (27–29 Ağu 2025): <https://www.wiz.io/blog/s1ngularity-supply-chain-attack>
- GitGuardian (27–29 Ağu 2025): <https://blog.gitguardian.com/the-nx-s1ngularity-attack-inside-the-credential-leak/>
- StepSecurity (27 Ağu 2025): <https://www.stepsecurity.io/blog/supply-chain-security-alert-popular-nx-build-system-package-compromised-with-data-stealing-malware>
- Snyk (27 Ağu 2025, 1 Eyl'de güncellendi): <https://snyk.io/blog/weaponizing-ai-coding-agents-for-malware-in-the-nx-malicious-package>

[pm]: https://nx.dev/blog/s1ngularity-postmortem
[ghsa]: https://github.com/nrwl/nx/security/advisories/GHSA-cxm3-wv7p-598c
[wiz]: https://www.wiz.io/blog/s1ngularity-supply-chain-attack
[gg]: https://blog.gitguardian.com/the-nx-s1ngularity-attack-inside-the-credential-leak/
[step]: https://www.stepsecurity.io/blog/supply-chain-security-alert-popular-nx-build-system-package-compromised-with-data-stealing-malware
[snyk]: https://snyk.io/blog/weaponizing-ai-coding-agents-for-malware-in-the-nx-malicious-package

---

Bu yazı, bir npm paket denetleyicisi olan [npmscan](https://npmscan.com/)'in geliştiricileri tarafından yazıldı. Buradaki hiçbir şey ona bağlı değil: her iddia açık bir kaynağa bağlanıyor ve kontrol betiği bu depodaki kodun tamamı. Düzeltmeler issue ya da PR olarak memnuniyetle karşılanır. Lisans: metin için [CC BY 4.0](LICENSE-TEXT.md), kod için [MIT](LICENSE).
