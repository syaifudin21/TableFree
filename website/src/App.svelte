<script>
  import {onMount} from 'svelte';
  import Icon from './Icon.svelte';
  import crab from '../../tablefree-icon.svg?url';
  import {displaySize,fetchRelease,latestRelease,platforms,releases,repository} from './releases.js';

  let data=$state({state:'loading',release:null});
  onMount(()=>{
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),6500);
    let mounted=true;
    fetchRelease(fetch,{signal:controller.signal}).then(result=>{if(mounted)data=result;}).finally(()=>clearTimeout(timeout));
    return ()=>{mounted=false;clearTimeout(timeout);controller.abort();};
  });
  const highlights=[
    {icon:'database',title:'PostgreSQL + Redis',text:'Buka beberapa koneksi dan kelola data dari satu jendela.'},
    {icon:'lock',title:'SSH + TLS',text:'Hubungkan ke server lewat SSH atau TLS. Profil tidak menyimpan kata sandi maupun isi kunci SSH.'},
    {icon:'keyboard',title:'Alur kerja desktop',text:'Telusuri objek, filter tabel, dan jalankan kueri baca saja di editor SQL.'}
  ];
</script>

<a class="skip" href="#utama">Lewati ke konten</a>
<header class="site-header">
  <div class="wrap nav-wrap">
    <a class="brand" href="#utama" aria-label="TableFree, beranda">
      <img src={crab} width="34" height="27" alt=""><span>TableFree<span>.</span></span>
    </a>
    <nav aria-label="Navigasi utama">
      <a class="nav-link" href="#unduh">Unduhan</a>
      <a class="nav-link nav-about" href="#tentang">Tentang</a>
      <a class="nav-github" href={repository} rel="noreferrer">GitHub <Icon name="external" size={17}/></a>
    </nav>
  </div>
</header>

<main id="utama" tabindex="-1">
  <section class="hero" aria-labelledby="title">
    <div class="wrap hero-grid">
      <div class="intro">
        <p class="eyebrow"><span></span> KLIEN DATABASE DESKTOP</p>
        <h1 id="title">Satu meja untuk <em>database Anda.</em></h1>
        <p class="intro-copy">Kelola PostgreSQL dan Redis dari satu aplikasi desktop. Terhubung langsung atau melalui SSH, tanpa mengirim kredensial ke layanan TableFree.</p>
        <div class="actions">
          <a class="primary" href="#unduh"><Icon name="download" size={19}/> Unduh TableFree</a>
          <a class="release-hero" href={data.release?.url||latestRelease} rel="noreferrer">Catatan rilis <Icon name="external" size={17}/></a>
        </div>
        <p class="platform-line">macOS <span></span> Windows <span></span> Linux</p>
      </div>

      <div class="art" aria-hidden="true">
        <div class="art-grid"></div>
        <div class="art-top"><span><i></i><i></i><i></i></span><span>TF / WORKSPACE</span></div>
        <div class="orb orb-1"></div><div class="orb orb-2"></div>
        <span class="cross cross-a">+</span><span class="cross cross-b">+</span>
        <img src={crab} width="800" height="620" alt="" fetchpriority="high">
        <div class="art-bottom"><span><i></i> RUANG KERJA LOKAL</span><span>PG <b>/</b> REDIS</span></div>
      </div>
    </div>
  </section>

  <section class="downloads wrap" id="unduh" aria-labelledby="downloads-title">
    <div class="section-top">
      <div>
        <p class="section-index"><span>01</span> / UNDUHAN</p>
        <h2 id="downloads-title">Pilih paket untuk komputer Anda.</h2>
      </div>
      <div class="release-status" aria-live="polite">
        {#if data.state==='ready'}
          <span class="stable"><i></i> Rilis stabil {data.release.tag}</span>
          {#if data.release.published}<span class="release-date">{data.release.published}</span>{/if}
        {:else if data.state==='loading'}
          <span class="stable loading"><i></i> Memeriksa rilis…</span>
        {:else if data.state==='empty'}
          <span class="stable loading"><i></i> Belum ada rilis stabil</span>
        {:else}
          <span class="stable loading"><i></i> Daftar langsung tidak tersedia</span>
        {/if}
      </div>
    </div>
    {#if data.state==='unavailable'||data.state==='empty'}
      <p class="notice">Daftar paket tetap bisa dibuka dari <a href={releases} rel="noreferrer">GitHub Releases</a>.</p>
    {/if}
    <div class="packages">
      {#each platforms as platform (platform.id)}
        {@const asset=data.release?.assets[platform.id]}
        <article class="package" data-platform={platform.id}>
          <div class="package-top">
            <span class="system-icon"><Icon name={platform.icon} size={23}/></span>
            <span class="extension">.{platform.packageType.toLowerCase()}</span>
          </div>
          <h3>{platform.system}</h3>
          <p class="arch">{platform.arch}</p>
          <p class="tip">{platform.tip}</p>
          {#if asset}
            <a class="package-action" href={asset.url} aria-label={'Unduh '+platform.system+' '+platform.arch+' ('+platform.packageType+')'} rel="noreferrer">
              <span><Icon name="download" size={18}/> Unduh {platform.packageType}</span>
              <small>{displaySize(asset.size)}</small>
            </a>
          {:else}
            <a class="package-action alternate" href={data.release?.url||releases} aria-label={'Lihat rilis GitHub untuk '+platform.system+' '+platform.arch} rel="noreferrer">
              <span>Lihat di GitHub</span><Icon name="external" size={18}/>
            </a>
            {#if data.state==='ready'}<small class="no-package">Belum tersedia di rilis stabil ini.</small>{/if}
          {/if}
        </article>
      {/each}
    </div>

    <div class="verify">
      <div class="verify-copy"><span class="verify-icon"><Icon name="checksum" size={21}/></span>
        <div><strong>Periksa sebelum memasang</strong><p>Cocokkan SHA-256 installer dengan checksum yang dipublikasikan di GitHub.</p></div>
      </div>
      <div class="verify-links">
        {#if data.release?.checksum}
          <a href={data.release.checksum.url} rel="noreferrer">SHA256SUMS.txt <Icon name="external" size={16}/></a>
        {:else}
          <a href={data.release?.url||releases} rel="noreferrer">Lihat aset &amp; checksum <Icon name="external" size={16}/></a>
        {/if}
        <a href={releases} rel="noreferrer">Semua rilis <Icon name="arrow" size={16}/></a>
      </div>
    </div>
    <p class="install-note">Paket macOS belum dinotariskan Apple, dan installer Windows belum ditandatangani Authenticode. Gunakan unduhan resmi dan jangan nonaktifkan perlindungan perangkat.</p>
  </section>

  <section class="about" id="tentang" aria-labelledby="about-title">
    <div class="wrap">
      <p class="section-index"><span>02</span> / TENTANG</p>
      <h2 id="about-title">Database Anda tetap di tangan Anda.</h2>
      <div class="highlights">
        {#each highlights as item (item.title)}
          <div><Icon name={item.icon} size={24}/><h3>{item.title}</h3><p>{item.text}</p></div>
        {/each}
      </div>
    </div>
  </section>
</main>

<footer class="site-footer">
  <div class="wrap foot">
    <a class="brand" href="#utama"><img src={crab} width="30" height="24" alt=""> <span>TableFree<span>.</span></span></a>
    <p>Situs unduhan resmi · GitHub Pages</p>
    <a href={repository} rel="noreferrer">Repositori <Icon name="external" size={16}/></a>
  </div>
</footer>
