<script>
  let {name,size=20}=$props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if name==='download'}
    <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>
  {:else if name==='external'}
    <path d="M8 16 17 7M8 7h9v9"/>
  {:else if name==='arrow'}
    <path d="M4 12h15m-6-6 6 6-6 6"/>
  {:else if name==='mac'}
    <rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M12 16.5v3m-4 0h8"/>
  {:else if name==='windows'}
    <path d="M3.5 5.5 20.5 3v18L3.5 18.5zM11.5 4.4v15.2M3.5 12h17"/>
  {:else if name==='linux'}
    <rect x="3.4" y="4.7" width="17.2" height="14.6" rx="2"/><path d="m7 9 2.7 3L7 15m5 0h4"/>
  {:else if name==='database'}
    <ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>
  {:else if name==='lock'}
    <rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>
  {:else if name==='keyboard'}
    <rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M7 10h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M7 14h.1m3.4 0h6"/>
  {:else if name==='checksum'}
    <path d="M12 22a9.8 9.8 0 0 0 7-9V5c-2.9-.7-5.1-1.9-7-3-1.9 1.1-4.1 2.3-7 3v8a9.8 9.8 0 0 0 7 9zM9 12l2 2 4-4"/>
  {/if}
</svg>
