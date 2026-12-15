document.addEventListener('DOMContentLoaded', () => {
    // ===================================================================
    // --- PENGATURAN APLIKASI ---
    // ===================================================================
    const CONFIG = {
        ADMIN_PASSWORD: 'hh', 
        HEADER_IMAGE_URL: 'https://i.postimg.cc/gJFgD3Gd/Whats-App-Image-2025-07-30-at-04-29-34.jpg',
        WHATSAPP_NUMBER: '6285161231424',
        // --- PENTING: Ganti URL gambar QRIS di bawah ini dengan URL gambar QRIS Anda ---
        QRIS_IMAGE_URL: 'https://i.postimg.cc/bybzDM86/Picsart-25-09-02-23-02-03-308.png',
        SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzhj5lsLSCvKdxeA_0YnDkDpsiUZwWLUWAY6raMqpr_1eEa8SGTh6rMETEtxiCf_xfw3Q/exec',
        ICONS: {
            admin: 'https://images.icon-icons.com/2136/PNG/96/google_admin_icon_131692.png',
            theme_light: 'https://images.icon-icons.com/1370/PNG/512/if-weather-3-2682848_90785.png',
            theme_dark: 'https://images.icon-icons.com/1152/PNG/512/1486506258-moon-night-astronomy-nature-moon-phase-sleep_81483.png',
            home: 'https://images.icon-icons.com/317/PNG/512/house-icon_34406.png',
            cart: 'https://images.icon-icons.com/259/PNG/128/ic_shopping_cart_128_28698.png',
            notifications: 'https://images.icon-icons.com/497/PNG/256/bell-christmas-icon_icon-icons.com_48920.png',
        }
    };
    
    // ===================================================================
    // --- KODE APLIKASI ---
    // ===================================================================

    let allProducts = [], allCategories = [], notifications = [], cart = [], currentProduct = null, allHistory = [];
    let activeCategory = '__all__';
    let productSearchQuery = '';
    let historyLoaded = false;
    let historyFetchPromise = null;
    let searchRenderTimer = null;
    const BESTSELLER_CACHE_KEY = 'hyrastore_best_sellers_v1';
    let bestSellerRows = [];
    let lastOrderForProof = null; // Variabel untuk menyimpan pesanan terakhir
    let checkoutBusy = false;
    let checkoutToastTimer = null;
    try { cart = JSON.parse(localStorage.getItem('hyra_cart') || '[]'); } catch (_) { cart = []; }
    try { if (localStorage.getItem('hyra_theme') === 'dark') document.body.classList.add('dark-mode'); } catch (_) {}
    function persistCart() { try { localStorage.setItem('hyra_cart', JSON.stringify(cart)); } catch (_) {} }
    const mainContent = document.getElementById('main-content');
    const adminPage = document.getElementById('admin-page');
    const productList = document.getElementById('product-list');
    const storeHeader = document.getElementById('store-header');
    let notifTimeout;

    const PRODUCT_CACHE_KEY = 'hyrastore_initial_data_v2';

    function readProductCache() {
        // Persistent cache survives browser/app restarts; sessionStorage is a fallback.
        try {
            const saved = localStorage.getItem(PRODUCT_CACHE_KEY);
            if (saved) return JSON.parse(saved);
        } catch (error) {
            console.warn('Cache lokal tidak dapat dibaca:', error);
        }
        try {
            const savedSession = sessionStorage.getItem('initialData');
            if (savedSession) {
                const parsed = JSON.parse(savedSession);
                writeProductCache(parsed);
                return parsed;
            }
        } catch (error) {
            console.warn('Cache sesi tidak dapat dibaca:', error);
        }
        return null;
    }

    function writeProductCache(data) {
        if (!data || typeof data !== 'object') return;
        const serialized = JSON.stringify(data);
        try { localStorage.setItem(PRODUCT_CACHE_KEY, serialized); }
        catch (error) { console.warn('Cache permanen penuh/tidak tersedia:', error); }
        try { sessionStorage.setItem('initialData', serialized); } catch (_) {}
    }

    function signalAppReady() {
        // Release the splash as soon as cached content or the first skeleton is on screen.
        document.dispatchEvent(new Event('hyra:ui-ready'));
    }

    function normalizeProductName(value) {
        return String(value || '').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
    }

    function calculateBestSellerRows(history) {
        const totals = new Map();
        (Array.isArray(history) ? history : []).forEach(row => {
            const name = String(row?.NamaProduk || '').trim();
            const qty = Number(row?.Qty) || 0;
            if (!name || qty <= 0) return;
            totals.set(name, (totals.get(name) || 0) + qty);
        });
        return [...totals.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id-ID'))
            .slice(0, 4);
    }

    function writeBestSellerCache(rows) {
        try {
            localStorage.setItem(BESTSELLER_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), items: rows }));
        } catch (_) {}
    }

    function readBestSellerCache() {
        try {
            const saved = JSON.parse(localStorage.getItem(BESTSELLER_CACHE_KEY) || 'null');
            return Array.isArray(saved?.items) ? saved.items : [];
        } catch (_) { return []; }
    }

    function renderBestSellers(rows = bestSellerRows) {
        const section = document.getElementById('best-sellers-section');
        const list = document.getElementById('best-sellers-list');
        if (!section || !list) return;
        const shouldShow = activeCategory === '__all__' && !productSearchQuery.trim();
        if (!shouldShow) { section.hidden = true; return; }

        const matched = (Array.isArray(rows) ? rows : []).map(([name, qty]) => {
            const key = normalizeProductName(name);
            const product = allProducts.find(item => normalizeProductName(item.Nama) === key);
            return product ? { product, qty: Number(qty) || 0 } : null;
        }).filter(Boolean).slice(0, 4);

        if (!matched.length) { section.hidden = true; list.replaceChildren(); return; }
        const fragment = document.createDocumentFragment();
        matched.forEach(({ product, qty }, index) => {
            const card = createProductCard(product, { badgeLabel: `BEST SELLER #${index + 1}`, salesQty: qty });
            fragment.appendChild(card);
        });
        list.replaceChildren(fragment);
        section.hidden = false;
    }

    function loadSalesHistory(force = false) {
        if (historyFetchPromise) return historyFetchPromise;
        if (!force && historyLoaded) return Promise.resolve(allHistory);
        const pending = (async () => {
            const response = await fetch(`${CONFIG.SCRIPT_URL}?action=getHistory&_=${Date.now()}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`Server riwayat merespons ${response.status}`);
            const data = await response.json();
            if (!Array.isArray(data)) throw new Error('Format data riwayat tidak sesuai');
            allHistory = data;
            historyLoaded = true;
            bestSellerRows = calculateBestSellerRows(data);
            writeBestSellerCache(bestSellerRows);
            renderBestSellers(bestSellerRows);
            return data;
        })();
        historyFetchPromise = pending;
        pending.then(
            () => { if (historyFetchPromise === pending) historyFetchPromise = null; },
            () => { if (historyFetchPromise === pending) historyFetchPromise = null; }
        );
        return pending;
    }

    function scheduleSalesHistoryPrefetch() {
        // Sales history is fetched after the storefront is already interactive.
        const cachedRows = readBestSellerCache();
        if (cachedRows.length) {
            bestSellerRows = cachedRows;
            renderBestSellers(bestSellerRows);
        }
        const start = () => loadSalesHistory().catch(error => {
            console.warn('Riwayat penjualan belum dapat diperbarui; memakai data best seller terakhir:', error);
        });
        if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 1600 });
        else window.setTimeout(start, 350);
    }

    function applyInitialData(data, preserveCategory = false) {
        if (!data || typeof data !== 'object') return;
        allProducts = Array.isArray(data.products) ? data.products : [];
        allCategories = Array.isArray(data.categories) ? data.categories : [];
        notifications = Array.isArray(data.notifications) ? data.notifications : [];

        const previousCategory = preserveCategory ? activeCategory : '__all__';
        renderDynamicCategories();
        const categoryExists = previousCategory === '__all__' ||
            allCategories.some(c => c['Nama Kategori'] === previousCategory);
        activeCategory = categoryExists ? previousCategory : '__all__';
        const selected = [...document.querySelectorAll('.category-item')]
            .find(el => el.dataset.category === activeCategory);
        if (selected) selected.classList.add('active');
        renderProducts(activeCategory, productSearchQuery);
        setupNotificationSlider();
        setupStickyCategories();
    }

    async function initializeApp() {
        renderStaticIcons();
        updateHeaderImage();
        if (!allProducts.length) renderSkeletonLoader();
        signalAppReady();

        try {
            const response = await fetch(`${CONFIG.SCRIPT_URL}?action=getInitialData`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`Server error: ${response.status}`);
            const initialData = await response.json();
            applyInitialData(initialData);
            writeProductCache(initialData);
            scheduleSalesHistoryPrefetch();
        } catch (error) {
            console.error('Error initializing app:', error);
            if (!allProducts.length) {
                productList.innerHTML = `<p style="text-align:center; grid-column:1/-1;">Gagal memuat data. Periksa koneksi dan coba lagi.</p>`;
            }
        }
    }

    function initializeFromCache() {
        renderStaticIcons();
        updateHeaderImage();
        const cachedData = readProductCache();
        if (cachedData && Array.isArray(cachedData.products)) {
            // Render immediately from the last successful visit, without waiting for Sheets.
            applyInitialData(cachedData);
            bestSellerRows = readBestSellerCache();
            renderBestSellers(bestSellerRows);
            signalAppReady();
            scheduleSalesHistoryPrefetch();
            initializeAppWithoutLoader();
        } else {
            initializeApp();
        }
    }

    async function initializeAppWithoutLoader() {
        try {
            const response = await fetch(`${CONFIG.SCRIPT_URL}?action=getInitialData`);
            if (!response.ok) return;
            const freshData = await response.json();
            const freshSerialized = JSON.stringify(freshData);
            let cachedSerialized = '';
            try { cachedSerialized = localStorage.getItem(PRODUCT_CACHE_KEY) || ''; } catch (_) {}
            if (!cachedSerialized) {
                try { cachedSerialized = sessionStorage.getItem('initialData') || ''; } catch (_) {}
            }

            if (freshSerialized !== cachedSerialized) {
                writeProductCache(freshData);
                applyInitialData(freshData, true);
            } else {
                // Refresh cache timestamp/content even when the visible data is unchanged.
                writeProductCache(freshData);
            }
        } catch (error) {
            // Offline/slow network: keep showing the last cached catalog.
            console.warn('Pembaruan latar belakang gagal; memakai cache terakhir:', error);
        }
    }

    function setupStickyCategories() {
        const wrapper = document.getElementById('category-wrapper');
        if (!wrapper || wrapper.dataset.stickyReady === '1') return;
        wrapper.dataset.stickyReady = '1';

        // Keep the original document space while pinning the category shelf to the viewport top.
        const spacer = document.createElement('div');
        spacer.id = 'category-sticky-spacer';
        spacer.style.display = 'none';
        wrapper.insertAdjacentElement('afterend', spacer);

        let triggerY = 0;
        let ticking = false;

        const update = () => {
            ticking = false;
            const shouldStick = window.scrollY >= triggerY;
            const isFixed = wrapper.classList.contains('is-sticky');
            if (shouldStick && !isFixed) {
                spacer.style.height = `${wrapper.offsetHeight}px`;
                spacer.style.display = 'block';
                wrapper.classList.add('is-sticky');
            } else if (!shouldStick && isFixed) {
                wrapper.classList.remove('is-sticky');
                spacer.style.display = 'none';
            }
        };

        const measure = () => {
            const wasFixed = wrapper.classList.contains('is-sticky');
            if (wasFixed) {
                wrapper.classList.remove('is-sticky');
                spacer.style.display = 'none';
            }
            triggerY = wrapper.getBoundingClientRect().top + window.scrollY;
            if (wasFixed) {
                spacer.style.height = `${wrapper.offsetHeight}px`;
                spacer.style.display = 'block';
                wrapper.classList.add('is-sticky');
            }
            update();
        };

        const onScroll = () => {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(update);
        };

        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', measure, { passive: true });
        measure();
    }

    function adjustCategoryAlignment() {
        const container = document.getElementById('category-icons-container');
        if (!container) return;
        const isOverflowing = container.scrollWidth > container.clientWidth;
        container.style.justifyContent = isOverflowing ? 'flex-start' : 'center';
    }

    function renderDynamicCategories() {
        const createImg = (url, alt) => `<img src="${url}" alt="${alt}" class="icon-img" onerror="this.style.display='none'">`;
        const categoryContainer = document.getElementById('category-icons-container');
        categoryContainer.innerHTML = '';

        const addCategory = (catName, iconHtml, label) => {
            const item = document.createElement('div');
            item.className = 'category-item';
            item.dataset.category = catName;
            item.innerHTML = `<div class="icon">${iconHtml}</div><span>${label}</span>`;
            item.addEventListener('click', () => {
                categoryContainer.querySelectorAll('.category-item').forEach(c => c.classList.remove('active'));
                item.classList.add('active');
                activeCategory = catName;
                renderProducts(catName, productSearchQuery);
            });
            categoryContainer.appendChild(item);
        };

        addCategory('__all__', '<svg class="category-all-symbol" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="6" height="6" rx="1.3"/><rect x="14.5" y="3.5" width="6" height="6" rx="1.3"/><rect x="3.5" y="14.5" width="6" height="6" rx="1.3"/><rect x="14.5" y="14.5" width="6" height="6" rx="1.3"/></svg>', 'Semua');
        const sortedCategories = [...(allCategories || [])].sort((a, b) => (Number(a.Urutan) || 0) - (Number(b.Urutan) || 0));
        sortedCategories.forEach(cat => {
            const catName = cat['Nama Kategori'];
            const iconUrl = cat['URL Ikon'];
            if (!catName) return;
            addCategory(catName, createImg(iconUrl, catName), catName);
        });
        setTimeout(adjustCategoryAlignment, 0);
    }

        function renderStaticIcons() {
        const navIcons = {
            home: `<svg class="nav-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7"/><path d="M5.5 9v11h13V9M9.5 20v-6h5v6"/></svg>`,
            cart: `<svg class="nav-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h8.5a2 2 0 0 0 1.9-1.4L21 8H6"/><circle cx="9.5" cy="20" r="1.2"/><circle cx="18" cy="20" r="1.2"/></svg>`,
            info: `<svg class="nav-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/><path d="M12 3V2"/></svg>`
        };
        const adminSvg = `<svg class="top-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z"/><path d="m19.4 13.5 1.1.9-1.5 2.6-1.4-.5a7.8 7.8 0 0 1-1.5.9l-.2 1.5h-3l-.3-1.5a7.8 7.8 0 0 1-1.5-.9l-1.4.5-1.5-2.6 1.1-.9a7 7 0 0 1 0-1.8l-1.1-.9 1.5-2.6 1.4.5a7.8 7.8 0 0 1 1.5-.9l.3-1.5h3l.2 1.5a7.8 7.8 0 0 1 1.5.9l1.4-.5 1.5 2.6-1.1.9a7 7 0 0 1 0 1.8Z"/></svg>`;
        const sunSvg = `<svg class="top-action-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>`;
        const moonSvg = `<svg class="top-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.7 8.7 0 1 0 20.2 15.1Z"/><path d="m16.8 3 .5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5.5-1.4Z"/></svg>`;
        document.getElementById('admin-icon-container').innerHTML = adminSvg;
        document.getElementById('theme-toggle').innerHTML = document.body.classList.contains('dark-mode') ? sunSvg : moonSvg; document.getElementById('home-btn').querySelector('.icon').innerHTML = navIcons.home; document.getElementById('cart-btn').querySelector('.icon').innerHTML = navIcons.cart; document.getElementById('notif-btn').querySelector('.icon').innerHTML = navIcons.info; }
    function renderSkeletonLoader() { productList.innerHTML = ''; for (let i = 0; i < 6; i++) { const skeletonCard = document.createElement('div'); skeletonCard.className = 'skeleton-card'; skeletonCard.innerHTML = `<div class="skeleton-img"></div><div class="skeleton-text"></div><div class="skeleton-text" style="width: 60%;"></div>`; productList.appendChild(skeletonCard); } }
    function createProductCard(product, options = {}) {
        const card = document.createElement('div');
        card.className = 'product-card';
        const productId = `${product.Nama}-${product.Kategori}`.replace(/\s+/g, '-');
        card.dataset.productId = productId;
        const safeName = String(product.Nama || 'Produk').replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
        const safeCategory = String(product.Kategori || '').replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
        const price = Number(product.Harga) || 0;
        const badgeLabel = options.badgeLabel || 'Favorit';
        const safeBadge = String(badgeLabel).replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
        const salesMeta = options.salesQty ? `<span class="best-seller-qty">${Number(options.salesQty).toLocaleString('id-ID')} terjual</span>` : '';
        card.innerHTML = `<div class="product-image-wrap"><img src="${product.Gambar || ''}" alt="${safeName}" loading="lazy" decoding="async" onerror="this.src='https://placehold.co/600x450/f3f1ed/777?text=HYRASTORE'"><span class="product-image-badge">${safeBadge}</span>${salesMeta}</div><div class="info"><span class="product-category-label">${safeCategory}</span><h3>${safeName}</h3><div class="price-container"><div><small>Harga</small><p>Rp ${price.toLocaleString('id-ID')}</p></div><button class="add-to-cart-icon-btn" data-product-id="${productId}" aria-label="Tambah ${safeName} ke keranjang">+</button></div></div>`;
        const addButton = card.querySelector('.add-to-cart-icon-btn');
        const addOrOpen = (event, fromButton = false) => {
            if (event) { event.preventDefault(); if (fromButton) event.stopPropagation(); }
            const hasVariations = product.Variasi && String(product.Variasi).split(',').some(v => v.trim() !== '');
            if (hasVariations) openProductModal(product);
            else {
                addProductToCart(product);
                triggerFlyToCartAnimation(card.querySelector('.product-image-wrap img'));
                showCartFeedback(product.Nama);
            }
        };
        addButton.addEventListener('click', event => addOrOpen(event, true));
        card.addEventListener('click', event => {
            if (event.target.closest('.add-to-cart-icon-btn')) return;
            addOrOpen(event, false);
        });
        return card;
    }

    function renderProducts(category = activeCategory, searchTerm = productSearchQuery) {
        activeCategory = category || '__all__';
        productSearchQuery = String(searchTerm || '');
        const query = productSearchQuery.trim().toLocaleLowerCase('id-ID');
        const filtered = allProducts.filter(p => {
            const inCategory = activeCategory === '__all__' || p.Kategori === activeCategory;
            const searchable = `${p.Nama || ''} ${p.Kategori || ''} ${p.Variasi || ''}`.toLocaleLowerCase('id-ID');
            return inCategory && (!query || searchable.includes(query));
        });
        const countLabel = document.getElementById('product-count-label');
        if (countLabel) countLabel.textContent = `${filtered.length} produk`;
        renderBestSellers(bestSellerRows);
        if (filtered.length === 0) {
            productList.innerHTML = `<div class="empty-products"><span>⌕</span><strong>${query ? 'Produk tidak ditemukan' : 'Belum ada produk'}</strong><p>${query ? 'Coba kata kunci lain atau pilih kategori berbeda.' : 'Produk untuk kategori ini belum tersedia.'}</p></div>`;
            return;
        }
        const fragment = document.createDocumentFragment();
        filtered.forEach(product => fragment.appendChild(createProductCard(product)));
        productList.replaceChildren(fragment);
    }
        function updateHeaderImage() { if (CONFIG.HEADER_IMAGE_URL) { storeHeader.style.backgroundImage = `url('${CONFIG.HEADER_IMAGE_URL}')`; } }
    function openProductModal(product) {
        if (!product) return;
        currentProduct = product;
        document.getElementById('modal-product-image').src = product.Gambar;
        document.getElementById('modal-product-name').textContent = product.Nama;
        const select = document.getElementById('variant-select');
        const options = document.getElementById('variant-options');
        const wrapper = document.getElementById('modal-product-variants');
        const variants = product.Variasi ? String(product.Variasi).split(',').map(v => v.trim()).filter(Boolean) : [];
        if (variants.length) {
            wrapper.style.display = 'block';
            select.innerHTML = variants.map(v => `<option value="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${v}</option>`).join('');
            options.innerHTML = variants.map((v, i) => `<button type="button" class="variant-option${i === 0 ? ' is-selected' : ''}" data-variant-index="${i}" aria-pressed="${i === 0 ? 'true' : 'false'}"><span class="variant-option-check">✓</span><span class="variant-option-name">${v}</span><span class="variant-option-arrow">›</span></button>`).join('');
            options.querySelectorAll('.variant-option').forEach(button => button.addEventListener('click', () => {
                const index = Number(button.dataset.variantIndex);
                select.selectedIndex = index;
                options.querySelectorAll('.variant-option').forEach(item => {
                    const active = item === button;
                    item.classList.toggle('is-selected', active);
                    item.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            }));
        } else {
            wrapper.style.display = 'none';
            select.innerHTML = '';
            options.innerHTML = '';
        }
        document.getElementById('product-modal').style.display = 'flex';
    }
    function handleAddToCart() {
        if (!currentProduct) return;
        const addedProduct = currentProduct;
        const v = document.getElementById('variant-select');
        const sv = v.parentElement.style.display !== 'none' ? v.value : '';
        const exist = cart.find(i => i.nama === addedProduct.Nama && i.variasi === sv);
        if (exist) { exist.qty++; }
        else { cart.push({ nama: addedProduct.Nama, harga: Number(addedProduct.Harga), gambar: addedProduct.Gambar, kategori: addedProduct.Kategori, variasi: sv, qty: 1 }); }
        document.getElementById('product-modal').style.display = 'none';
        updateCartUI();
        triggerFlyToCartAnimation(document.getElementById('modal-product-image'));
        showCartFeedback(addedProduct.Nama);
    }
    function updateCartUI() { const badge = document.getElementById('cart-badge'); const list = document.getElementById('cart-items-list'); const totalEl = document.getElementById('cart-total'); const totalItems = cart.reduce((s, i) => s + i.qty, 0);
        persistCart(); let totalAmount = 0; badge.textContent = totalItems; if (totalItems > 0) { badge.classList.add('active'); } else { badge.classList.remove('active'); } list.innerHTML = ''; if (cart.length === 0) { list.innerHTML = '<p>Keranjang kosong.</p>'; } else { cart.forEach((item, index) => { totalAmount += item.harga * item.qty; list.innerHTML += `<div class="cart-item"><img class="cart-item-image" src="${item.gambar}" alt="${item.nama}"><div class="cart-item-details"><strong>${item.nama}</strong> ${item.variasi ? `<span class="cart-item-variant">(${item.variasi})</span>` : ''}<small>Rp ${item.harga.toLocaleString('id-ID')}</small></div><div class="cart-qty-control" aria-label="Jumlah ${item.nama}"><button class="qty-btn" type="button" aria-label="Kurangi jumlah" data-index="${index}" data-change="-1">−</button><output class="qty-value">${item.qty}</output><button class="qty-btn" type="button" aria-label="Tambah jumlah" data-index="${index}" data-change="1">+</button></div></div>`; }); } totalEl.textContent = `Rp ${totalAmount.toLocaleString('id-ID')}`; }
    function updateCartQuantity(i, c) { if (cart[i]) { cart[i].qty += c; if (cart[i].qty <= 0) { cart.splice(i, 1); } updateCartUI(); } }
    function getCheckoutSnapshot() {
        if (!Array.isArray(cart) || cart.length === 0) {
            return { ok: false, message: 'Keranjang masih kosong.' };
        }

        const items = [];
        for (const item of cart) {
            const name = String(item.nama || '').trim();
            const price = Number(item.harga);
            const qty = Number(item.qty);
            if (!name || !Number.isFinite(price) || price < 0 || !Number.isInteger(qty) || qty < 1 || qty > 999) {
                return { ok: false, message: 'Ada produk dengan harga atau jumlah yang tidak valid. Periksa kembali keranjang.' };
            }
            items.push({
                nama: name,
                harga: price,
                gambar: String(item.gambar || ''),
                kategori: String(item.kategori || ''),
                variasi: String(item.variasi || ''),
                qty
            });
        }

        const total = items.reduce((sum, item) => sum + item.harga * item.qty, 0);
        if (!Number.isFinite(total) || total < 0) {
            return { ok: false, message: 'Total pesanan tidak valid. Silakan periksa keranjang.' };
        }

        const notes = String(document.getElementById('cart-notes')?.value || '').trim();
        if (notes.length > 1000) {
            return { ok: false, message: 'Catatan terlalu panjang. Maksimal 1.000 karakter.' };
        }

        return { ok: true, items, total, notes };
    }

    function showCheckoutFeedback(message, type = 'info') {
        const box = document.getElementById('checkout-feedback');
        if (!box) return;
        box.hidden = false;
        box.className = `checkout-feedback is-${type}`;
        box.textContent = message;
    }

    function clearCheckoutFeedback() {
        const box = document.getElementById('checkout-feedback');
        if (!box) return;
        box.hidden = true;
        box.textContent = '';
        box.className = 'checkout-feedback';
    }

    function setCheckoutBusy(isBusy, activeMethod = '') {
        checkoutBusy = isBusy;
        const whatsappButton = document.getElementById('order-whatsapp-btn');
        const qrisButton = document.getElementById('order-qris-btn');
        const closeButton = document.getElementById('close-cart-btn');
        const notesField = document.getElementById('cart-notes');
        const controls = [whatsappButton, qrisButton];

        controls.forEach(button => {
            if (!button) return;
            if (!button.dataset.originalLabel) button.dataset.originalLabel = button.textContent.trim();
            button.disabled = isBusy;
            button.setAttribute('aria-busy', isBusy ? 'true' : 'false');
            if (isBusy && button.id === activeMethod) {
                button.innerHTML = '<span class="checkout-spinner" aria-hidden="true"></span> Memproses...';
            } else {
                button.textContent = button.dataset.originalLabel;
            }
        });

        if (closeButton) closeButton.disabled = isBusy;
        if (notesField) notesField.disabled = isBusy;
        document.querySelectorAll('#cart-items-list .qty-btn').forEach(button => {
            button.disabled = isBusy;
        });
        document.getElementById('cart-modal')?.classList.toggle('checkout-is-busy', isBusy);
    }

    async function saveCheckoutTransaction(data) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 25000);
        try {
            const response = await fetch(CONFIG.SCRIPT_URL, {
                method: 'POST',
                body: JSON.stringify({ action: 'saveTransaction', data }),
                signal: controller.signal
            });
            if (!response.ok) throw new Error(`Server merespons dengan status ${response.status}.`);
            let result;
            try {
                result = await response.json();
            } catch (_) {
                throw new Error('Respons server tidak dapat dibaca. Status pencatatan belum dapat dipastikan.');
            }
            if (!result || result.status !== 'success') {
                throw new Error(result?.message || 'Server belum mengonfirmasi penyimpanan pesanan.');
            }
            return result;
        } catch (error) {
            if (error.name === 'AbortError') {
                throw new Error('Koneksi terlalu lama. Status pesanan belum dapat dipastikan; periksa ke admin sebelum mengirim ulang.');
            }
            throw error;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    function clearCartAfterCheckout() {
        cart = [];
        persistCart();
        const notesField = document.getElementById('cart-notes');
        if (notesField) notesField.value = '';
        updateCartUI();
    }

    function showCheckoutToast(message, type = 'success') {
        const toast = document.getElementById('toast');
        if (!toast) return;
        if (checkoutToastTimer) clearTimeout(checkoutToastTimer);
        toast.textContent = message;
        toast.dataset.type = type;
        toast.classList.remove('show');
        void toast.offsetWidth;
        toast.classList.add('show');
        checkoutToastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
    }

    async function sendOrder() {
        if (checkoutBusy) return;
        const snapshot = getCheckoutSnapshot();
        if (!snapshot.ok) {
            showCheckoutFeedback(snapshot.message, 'error');
            return;
        }

        const messageLines = ['Hallo Dapur Doa Umi x Risoles Hyra, Saya Mau Pesan:', ''];
        snapshot.items.forEach(item => {
            messageLines.push(`*${item.nama}* ${item.variasi ? `(${item.variasi})` : ''}`);
            messageLines.push(`- Jumlah: ${item.qty} x Rp ${item.harga.toLocaleString('id-ID')}`);
            messageLines.push('');
        });
        messageLines.push(`*Total Pembayaran: Rp ${snapshot.total.toLocaleString('id-ID')}*`);
        if (snapshot.notes) messageLines.push(`*Catatan:* ${snapshot.notes}`);

        const whatsappUrl = `https://api.whatsapp.com/send?phone=${CONFIG.WHATSAPP_NUMBER}&text=${encodeURIComponent(messageLines.join('\n'))}`;
        // Open WhatsApp synchronously during the click gesture to avoid popup blocking.
        const whatsappWindow = window.open(whatsappUrl, '_blank');
        if (!whatsappWindow) {
            showCheckoutFeedback('WhatsApp tidak dapat dibuka. Izinkan pop-up atau coba buka kembali dari tombol Pesan WhatsApp. Keranjang tetap aman.', 'error');
            return;
        }

        setCheckoutBusy(true, 'order-whatsapp-btn');
        showCheckoutFeedback('WhatsApp dibuka. Pesanan sedang dicatat ke sistem toko...', 'processing');
        try {
            await saveCheckoutTransaction({ items: snapshot.items, catatan: snapshot.notes });
            clearCartAfterCheckout();
            document.getElementById('cart-modal').style.display = 'none';
            clearCheckoutFeedback();
            showCheckoutToast('Pesanan berhasil dicatat. Lanjutkan pengiriman pesan di WhatsApp.');
        } catch (error) {
            console.error('Gagal mengonfirmasi pencatatan pesanan WhatsApp:', error);
            showCheckoutFeedback(`${error.message} Keranjang tidak dikosongkan. Jangan kirim pesanan ulang sebelum memeriksa statusnya dengan admin.`, 'error');
            showCheckoutToast('Status pencatatan belum dapat dipastikan.', 'error');
        } finally {
            setCheckoutBusy(false);
        }
    }

    // --- FUNGSI PEMBAYARAN QRIS & BUKTI TRANSFER ---
    async function showQrisModal() {
        if (checkoutBusy) return;
        const snapshot = getCheckoutSnapshot();
        if (!snapshot.ok) {
            showCheckoutFeedback(snapshot.message, 'error');
            return;
        }

        setCheckoutBusy(true, 'order-qris-btn');
        showCheckoutFeedback('Menyiapkan QRIS dan mencatat pesanan ke sistem...', 'processing');
        const spreadsheetNotes = `Pembayaran via QRIS. Catatan Pembeli: ${snapshot.notes || '-'}`;
        try {
            await saveCheckoutTransaction({ items: snapshot.items, catatan: spreadsheetNotes });

            lastOrderForProof = {
                items: snapshot.items.map(item => ({ ...item })),
                notes: snapshot.notes,
                total: snapshot.total
            };

            document.getElementById('qris-image').src = CONFIG.QRIS_IMAGE_URL;
            document.getElementById('qris-total').textContent = `Rp ${snapshot.total.toLocaleString('id-ID')}`;
            clearCartAfterCheckout();
            document.getElementById('cart-modal').style.display = 'none';
            clearCheckoutFeedback();
            document.getElementById('qris-modal').style.display = 'flex';
        } catch (error) {
            console.error('Gagal mengonfirmasi pencatatan pesanan QRIS:', error);
            showCheckoutFeedback(`${error.message} Keranjang tetap tersimpan. Periksa status ke admin sebelum mencoba kembali.`, 'error');
        } finally {
            setCheckoutBusy(false);
        }
    }

    // --- AKHIR FUNGSI ---

    function sendTransferProof() {
        if (!lastOrderForProof || lastOrderForProof.items.length === 0) {
            alert("Tidak ada data pesanan terakhir untuk dikirim. Silakan lakukan pemesanan terlebih dahulu.");
            return;
        }

        const { items, notes, total } = lastOrderForProof;

        let message = `Halo, saya ingin konfirmasi pembayaran dan mengirimkan bukti transfer untuk pesanan berikut:\n\n`;
        items.forEach(item => {
            message += `*${item.nama}* ${item.variasi ? `(${item.variasi})` : ''}\n`;
            message += `- Jumlah: ${item.qty} x Rp ${item.harga.toLocaleString('id-ID')}\n\n`;
        });
        message += `*Total Pembayaran: Rp ${total.toLocaleString('id-ID')}*\n`;
        if (notes) {
            message += `*Catatan:* ${notes}\n`;
        }
        message += `\nMohon dicek kembali. Terima kasih.`;

        const whatsappUrl = `https://api.whatsapp.com/send?phone=${CONFIG.WHATSAPP_NUMBER}&text=${encodeURIComponent(message)}`;
        window.open(whatsappUrl, '_blank');
    }
    // --- AKHIR FUNGSI ---

    function addProductToCart(product) { if (!product) return; const existingItem = cart.find(item => item.nama === product.Nama && !item.variasi); if (existingItem) { existingItem.qty++; } else { cart.push({ nama: product.Nama, harga: Number(product.Harga), gambar: product.Gambar, kategori: product.Kategori, variasi: '', qty: 1 }); } updateCartUI(); }
    let cartFeedbackTimer = null;
    function showCartFeedback(productName) {
        let toast = document.getElementById('cart-add-feedback');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'cart-add-feedback';
            toast.className = 'cart-add-feedback';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            document.body.appendChild(toast);
        }
        toast.innerHTML = `<span class="cart-feedback-check">✓</span><span><strong>Masuk keranjang</strong><small>${String(productName || 'Produk').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))}</small></span>`;
        toast.classList.remove('show');
        void toast.offsetWidth;
        toast.classList.add('show');
        const badge = document.getElementById('cart-badge');
        if (badge) { badge.classList.remove('cart-badge-pop'); void badge.offsetWidth; badge.classList.add('cart-badge-pop'); }
        if (cartFeedbackTimer) clearTimeout(cartFeedbackTimer);
        cartFeedbackTimer = setTimeout(() => toast.classList.remove('show'), 2100);
    }

    function triggerFlyToCartAnimation(startElement) { const cartBtn = document.getElementById('cart-btn'); const endRect = cartBtn.getBoundingClientRect(); const startRect = startElement.getBoundingClientRect(); const flyEl = document.createElement('div'); flyEl.className = 'fly-to-cart-element'; document.body.appendChild(flyEl); flyEl.style.left = `${startRect.left + startRect.width / 2}px`; flyEl.style.top = `${startRect.top + startRect.height / 2}px`; const endX = endRect.left + endRect.width / 2 - startRect.left - startRect.width / 2; const endY = endRect.top + endRect.height / 2 - startRect.top - startRect.height / 2; flyEl.style.setProperty('--cart-end-x', `${endX}px`); flyEl.style.setProperty('--cart-end-y', `${endY}px`); flyEl.addEventListener('animationend', () => { flyEl.remove(); }); }
    let notifAutoTimer = null;
    let notifCloseTimer = null;

    function setupNotificationSlider() {
        const bar = document.getElementById('notification-bar');
        const slider = document.getElementById('notification-slider');
        if (!bar || !slider) return;

        if (notifAutoTimer) clearTimeout(notifAutoTimer);
        if (notifCloseTimer) clearTimeout(notifCloseTimer);
        notifAutoTimer = null;
        notifCloseTimer = null;

        slider.innerHTML = '';
        slider.style.transition = 'none';
        slider.style.transform = '';

        if (!Array.isArray(notifications) || notifications.length === 0) {
            bar.classList.remove('visible');
            bar.style.display = 'none';
            return;
        }

        const escapeNotif = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
        }[ch]));

        const makeSlide = notif => {
            const slide = document.createElement('div');
            slide.className = 'notification-slide';
            slide.innerHTML = `<div class="notification-content-wrapper"><h4>${escapeNotif(notif.Judul)}</h4><p>${escapeNotif(notif.Isi)}</p></div>`;
            return slide;
        };

        const count = notifications.length;
        notifications.forEach(notif => slider.appendChild(makeSlide(notif)));
        // One clone after the last real slide makes last -> first animate left like every other move.
        if (count > 1) slider.appendChild(makeSlide(notifications[0]));

        let position = 0;
        let automaticSteps = 0;
        let pointerStartX = 0;
        let pointerStartY = 0;
        let pointerActive = false;
        let closed = false;
        let transitioning = false;
        let transitionTimer = null;
        let transitionId = 0;
        let nextAutoDelay = 7000;

        const clearAutoTimer = () => {
            if (notifAutoTimer) clearTimeout(notifAutoTimer);
            notifAutoTimer = null;
        };

        const closeNotificationBar = () => {
            if (closed) return;
            closed = true;
            clearAutoTimer();
            if (transitionTimer) clearTimeout(transitionTimer);
            transitionTimer = null;
            bar.classList.remove('visible');
            notifCloseTimer = setTimeout(() => {
                bar.style.display = 'none';
            }, 520);
        };

        const scheduleAuto = delay => {
            clearAutoTimer();
            if (closed || transitioning || pointerActive) return;
            notifAutoTimer = setTimeout(() => {
                notifAutoTimer = null;
                advance(true);
            }, delay);
        };

        const finishMove = id => {
            if (id !== transitionId || closed) return;
            if (transitionTimer) clearTimeout(transitionTimer);
            transitionTimer = null;
            transitioning = false;

            // Landed on the appended first-slide clone: silently normalize to real first.
            if (count > 1 && position === count) {
                position = 0;
                slider.style.transition = 'none';
                slider.style.transform = 'translate3d(0,0,0)';
                void slider.offsetWidth;
            }

            if (automaticSteps >= count) {
                closeNotificationBar();
            } else {
                scheduleAuto(nextAutoDelay);
                nextAutoDelay = 7000;
            }
        };

        const advance = automatic => {
            if (closed || transitioning || count <= 1) {
                if (automatic && count === 1) closeNotificationBar();
                return;
            }

            transitioning = true;
            position += 1;
            if (automatic) automaticSteps += 1;

            const id = ++transitionId;
            slider.style.transition = 'transform .48s cubic-bezier(.22,.72,.2,1)';
            slider.style.transform = `translate3d(${-position * 100}%,0,0)`;

            // transitionend is preferred; timeout fallback keeps mobile browsers reliable.
            transitionTimer = setTimeout(() => finishMove(id), 620);
        };

        slider.ontransitionend = event => {
            if (event.target !== slider || event.propertyName !== 'transform' || !transitioning) return;
            finishMove(transitionId);
        };

        const resumeAfterUser = () => {
            if (closed) return;
            automaticSteps = 0;
            nextAutoDelay = 4000;
            if (!transitioning) {
                scheduleAuto(4000);
                nextAutoDelay = 7000;
            }
        };

        slider.onpointerdown = event => {
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            clearAutoTimer();
            pointerStartX = event.clientX;
            pointerStartY = event.clientY;
            pointerActive = true;
        };

        slider.onpointerup = event => {
            if (!pointerActive) return;
            pointerActive = false;
            const dx = event.clientX - pointerStartX;
            const dy = event.clientY - pointerStartY;

            // A horizontal swipe in either direction advances to the next notice.
            // This keeps every slide transition consistently moving right-to-left.
            if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                if (!transitioning && count > 1) advance(false);
            }
            resumeAfterUser();
        };

        slider.onpointercancel = () => {
            if (!pointerActive) return;
            pointerActive = false;
            resumeAfterUser();
        };

        slider.onclick = () => {
            if (!pointerActive) resumeAfterUser();
        };

        bar.style.display = 'block';
        slider.style.transition = 'none';
        slider.style.transform = 'translate3d(0,0,0)';
        requestAnimationFrame(() => {
            bar.classList.add('visible');
            scheduleAuto(7000);
        });
    }

    const adminFormModal = document.getElementById('admin-form-modal');
    function requestAdminPassword() {
        return new Promise(resolve => {
            const overlay = document.createElement('div');
            overlay.className = 'hyra-login-overlay';
            overlay.innerHTML = `
              <section class="hyra-login-glass" role="dialog" aria-modal="true" aria-labelledby="hyra-login-title">
                <div class="hyra-login-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.2c0 4.7 3.2 8.1 7.5 9.8 4.3-1.7 7.5-5.1 7.5-9.8V6L12 3Z"/><path d="m9 12 2 2 4-4"/></svg></div>
                <p class="hyra-login-eyebrow">HYRASTORE • SECURE ACCESS</p>
                <h2 id="hyra-login-title">Login Admin</h2>
                <p class="hyra-login-desc">Masukkan kata sandi untuk mengelola toko.</p>
                <form class="hyra-login-form">
                  <label for="hyra-admin-password">Kata sandi admin</label>
                  <div class="hyra-password-field"><input id="hyra-admin-password" type="password" autocomplete="current-password" placeholder="Masukkan kata sandi" required><button type="button" class="hyra-password-toggle" aria-label="Tampilkan kata sandi"><svg viewBox="0 0 24 24"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/></svg></button></div>
                  <p class="hyra-login-error" role="alert" aria-live="polite"></p>
                  <div class="hyra-login-actions"><button type="button" class="hyra-login-cancel">Batal</button><button type="submit" class="hyra-login-submit">Masuk <span aria-hidden="true">→</span></button></div>
                </form>
              </section>`;
            document.body.appendChild(overlay);
            const form = overlay.querySelector('form');
            const input = overlay.querySelector('input');
            const error = overlay.querySelector('.hyra-login-error');
            let settled = false;
            const finish = value => { if (settled) return; settled = true; overlay.classList.add('is-closing'); setTimeout(() => overlay.remove(), 160); resolve(value); };
            overlay.querySelector('.hyra-login-cancel').addEventListener('click', () => finish(null));
            overlay.querySelector('.hyra-password-toggle').addEventListener('click', e => {
                const visible = input.type === 'password'; input.type = visible ? 'text' : 'password';
                e.currentTarget.setAttribute('aria-label', visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
            });
            form.addEventListener('submit', e => { e.preventDefault(); if (!input.value.trim()) { error.textContent = 'Kata sandi wajib diisi.'; return; } if (input.value !== CONFIG.ADMIN_PASSWORD) { error.textContent = 'Kata sandi tidak sesuai. Coba lagi.'; input.value = ''; input.focus(); return; } finish(input.value); });
            overlay.addEventListener('click', e => { if (e.target === overlay) finish(null); });
            const onKey = e => { if (e.key === 'Escape' && !settled) { document.removeEventListener('keydown', onKey); finish(null); } };
            document.addEventListener('keydown', onKey);
            form.addEventListener('submit', () => document.removeEventListener('keydown', onKey), { once: true });
            requestAnimationFrame(() => input.focus());
        });
    }
    async function showAdminPanel() {
        const password = await requestAdminPassword();
        if (password !== CONFIG.ADMIN_PASSWORD) return;
        mainContent.style.display = 'none';
        adminPage.style.display = 'block';
        adminPage.innerHTML = '<div class="hyra-admin-loading">Membuka dashboard admin…</div>';
        try {
            // Home prefetch usually completes this before login. Reuse it instead of refetching.
            if (!historyLoaded) await loadSalesHistory();
            if (adminPage.style.display !== 'none') renderAdminPage();
        } catch (e) {
            adminPage.innerHTML = '<div class="hyra-admin-loading">Riwayat belum dapat dimuat. Periksa koneksi, lalu tekan Refresh.</div>';
        }
    }
    function renderAdminPage() {
        const a = adminPage;
        a.innerHTML = `<div class="hyra-admin-heading"><div><p class="hyra-eyebrow">HYRASTORE MANAGEMENT</p><h1>Dashboard Admin</h1><p class="hyra-subtitle">Pantau toko dan transaksi dalam satu tempat.</p></div><button class="btn-secondary" id="refresh-admin-btn">↻ Refresh</button></div>
        <div id="admin-tabs">
          <div class="admin-tab active" data-tab="dashboard">Dashboard</div>
          <div class="admin-tab" data-tab="transaksi">Pesanan Baru</div>
          <div class="admin-tab" data-tab="pesanan">Selesai & Batal</div>
          <div class="admin-tab" data-tab="produk">Produk</div>
          <div class="admin-tab" data-tab="notifikasi">Notifikasi</div>
        </div>
        <div id="admin-content" style="min-height:300px;">
          <div id="tab-dashboard" class="admin-tab-content active"></div>
          <div id="tab-transaksi" class="admin-tab-content"></div>
          <div id="tab-pesanan" class="admin-tab-content"></div>
          <div id="tab-produk" class="admin-tab-content"></div>
          <div id="tab-notifikasi" class="admin-tab-content"></div>
        </div>
        <button class="btn-secondary" id="exit-admin-btn" style="margin-top:20px;">Kembali ke Toko</button>`;
        renderAdminDashboard();
        renderAdminOrders();
        renderAdminProducts();
        renderAdminNotifications();
        a.querySelectorAll('.admin-tab').forEach(t => t.addEventListener('click', e => {
          a.querySelectorAll('.admin-tab, .admin-tab-content').forEach(el => el.classList.remove('active'));
          e.currentTarget.classList.add('active');
          a.querySelector(`#tab-${e.currentTarget.dataset.tab}`).classList.add('active');
        }));
        document.getElementById('refresh-admin-btn').addEventListener('click', async e => {
          const b=e.currentTarget; b.disabled=true; b.textContent='Memuat...';
          try {
            await loadSalesHistory(true);
            renderAdminDashboard(); renderAdminOrders();
          } catch(err) { alert(err.message || 'Gagal memperbarui dashboard'); }
          finally { b.disabled=false; b.textContent='↻ Refresh'; }
        });
        document.getElementById('exit-admin-btn').addEventListener('click', () => { mainContent.style.display = 'block'; a.style.display = 'none'; initializeFromCache(); });
    }

    function renderAdminDashboard() {
        const target=document.getElementById('tab-dashboard');
        if(!target) return;
        const grouped={};
        allHistory.forEach(row=>{
          const id=String(row.ID_Pesanan ?? ''); if(!id) return;
          if(!grouped[id]) grouped[id]=[];
          grouped[id].push(row);
        });
        const orders=Object.entries(grouped).map(([id,rows])=>{
          const first=rows[0];
          const total=rows.reduce((sum,row)=>sum+(Number(row.TotalHarga)||0),0);
          const date=first.Timestamp ? new Date(first.Timestamp) : null;
          return {id,rows,first,total,date,status:String(first.Status||'Baru')};
        });
        const todayKey=new Date().toLocaleDateString('en-CA');
        const sameDay=d=>d && !Number.isNaN(d.getTime()) && d.toLocaleDateString('en-CA')===todayKey;
        const todayOrders=orders.filter(o=>sameDay(o.date));
        const todayRevenue=todayOrders.filter(o=>o.status==='Selesai').reduce((s,o)=>s+o.total,0);
        const completed=orders.filter(o=>o.status==='Selesai');
        const pending=orders.filter(o=>o.status==='Baru');
        const canceled=orders.filter(o=>o.status==='Batal');
        const units=allHistory.reduce((s,r)=>s+(Number(r.Qty)||0),0);
        const productTotals={};
        allHistory.forEach(r=>{
          const name=String(r.NamaProduk||'Produk tidak diketahui');
          productTotals[name]=(productTotals[name]||0)+(Number(r.Qty)||0);
        });
        const best=Object.entries(productTotals).sort((a,b)=>b[1]-a[1]).slice(0,5);
        const days=[];
        for(let i=6;i>=0;i--){
          const d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()-i);
          const key=d.toLocaleDateString('en-CA');
          const value=completed.filter(o=>o.date && o.date.toLocaleDateString('en-CA')===key).reduce((s,o)=>s+o.total,0);
          days.push({label:d.toLocaleDateString('id-ID',{weekday:'short'}),value});
        }
        const max=Math.max(1,...days.map(d=>d.value));
        const fmt=n=>'Rp '+Math.round(n).toLocaleString('id-ID');
        const bars=days.map(d=>`<div class="hyra-chart-col"><div class="hyra-chart-value">${d.value?fmt(d.value):'—'}</div><div class="hyra-chart-track"><div class="hyra-chart-bar" style="height:${Math.max(d.value?5:0,(d.value/max)*100)}%"></div></div><span>${d.label}</span></div>`).join('');
        const bestHtml=best.length?best.map(([name,qty])=>`<div class="hyra-rank-row"><span>${escapeAdminText(name)}</span><strong>${qty} terjual</strong></div>`).join(''):'<p class="hyra-empty">Belum ada data produk terjual.</p>';
        const recent=orders.slice().sort((a,b)=>(b.date?.getTime()||0)-(a.date?.getTime()||0)).slice(0,6);
        const recentHtml=recent.length?recent.map(o=>`<div class="hyra-recent-row"><div><strong>#${escapeAdminText(o.id)}</strong><small>${o.date&&!Number.isNaN(o.date.getTime())?o.date.toLocaleString('id-ID'):'Tanggal tidak tersedia'}</small></div><div class="hyra-recent-right"><strong>${fmt(o.total)}</strong><span class="hyra-status status-${o.status==='Selesai'?'done':o.status==='Batal'?'cancel':'pending'}">${escapeAdminText(o.status)}</span></div></div>`).join(''):'<p class="hyra-empty">Belum ada transaksi.</p>';
        target.innerHTML=`
          <div class="hyra-stat-grid">
            <article class="hyra-stat-card"><span>Omzet selesai hari ini</span><strong>${fmt(todayRevenue)}</strong><small>${todayOrders.length} pesanan hari ini</small></article>
            <article class="hyra-stat-card"><span>Total transaksi</span><strong>${orders.length}</strong><small>${units} item tercatat</small></article>
            <article class="hyra-stat-card"><span>Menunggu diproses</span><strong>${pending.length}</strong><small>Pesanan berstatus Baru</small></article>
            <article class="hyra-stat-card"><span>Pesanan selesai</span><strong>${completed.length}</strong><small>${canceled.length} pesanan batal</small></article>
          </div>
          <div class="hyra-dashboard-grid">
            <section class="hyra-panel hyra-chart-panel"><div class="hyra-panel-head"><div><h3>Penjualan 7 hari</h3><p>Nilai pesanan dengan status Selesai</p></div><span class="hyra-panel-tag">7 HARI</span></div><div class="hyra-chart">${bars}</div></section>
            <section class="hyra-panel"><div class="hyra-panel-head"><div><h3>Produk terlaris</h3><p>Berdasarkan jumlah item di riwayat</p></div></div><div class="hyra-rank-list">${bestHtml}</div></section>
          </div>
          <section class="hyra-panel hyra-recent-panel"><div class="hyra-panel-head"><div><h3>Transaksi terbaru</h3><p>Enam pesanan terakhir dari Google Sheets</p></div></div><div>${recentHtml}</div></section>
          <p class="hyra-data-note">Data dashboard dihitung dari riwayat transaksi yang tersedia. Omzet hanya menghitung pesanan berstatus Selesai; stok dan laba belum dihitung karena kolomnya belum tersedia di skema data saat ini.</p>`;
    }

    function escapeAdminText(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    }
    function renderAdminProducts() { const c = document.getElementById('tab-produk'); let t = `<table class="admin-table"><thead><tr><th>Nama</th><th>Kategori</th><th>Aksi</th></tr></thead><tbody>`; allProducts.forEach((p, i) => { t += `<tr><td>${p.Nama}</td><td>${p.Kategori}</td><td><button onclick="openProductForm('edit',${i})">Edit</button><button onclick="deleteProduct(${i})">Hapus</button></td></tr>` }); t += `</tbody></table>`; c.innerHTML = t + '<button onclick="openProductForm(\'add\')">Tambah</button> <button class="btn-save" onclick="saveDataToSheet(event, \'Produk\')">Simpan ke Sheet</button>'; }
    window.openProductForm = (m, i = null) => { const p = m === 'edit' ? allProducts[i] : { Nama: '', Kategori: '', Harga: '', Gambar: '', Variasi: '' }; adminFormModal.querySelector('h3').textContent = m === 'edit' ? 'Edit Produk' : 'Tambah Produk'; adminFormModal.querySelector('#admin-form-content').innerHTML = `<div class="form-group"><label>Nama</label><input id="form-nama" value="${p.Nama}"></div><div class="form-group"><label>Kategori</label><input id="form-kategori" value="${p.Kategori}"></div><div class="form-group"><label>Harga</label><input id="form-harga" type="number" value="${p.Harga}"></div><div class="form-group"><label>URL Gambar</label><input id="form-gambar" value="${p.Gambar}"></div><div class="form-group"><label>Variasi (koma)</label><input id="form-variasi" value="${p.Variasi}"></div>`; adminFormModal.querySelector('#admin-form-save-btn').onclick = () => saveProductForm(m, i); adminFormModal.style.display = 'flex'; };
    function saveProductForm(m, i) { const uP = { Nama: document.getElementById('form-nama').value, Kategori: document.getElementById('form-kategori').value, Harga: parseInt(document.getElementById('form-harga').value) || 0, Gambar: document.getElementById('form-gambar').value, Variasi: document.getElementById('form-variasi').value }; if (m === 'edit') { allProducts[i] = uP; } else { allProducts.push(uP); } adminFormModal.style.display = 'none'; renderAdminProducts(); };
    window.deleteProduct = (i) => { if (confirm(`Hapus ${allProducts[i].Nama}?`)) { allProducts.splice(i, 1); renderAdminProducts(); } };
    function renderAdminNotifications() { const c = document.getElementById('tab-notifikasi'); let t = `<table class="admin-table"><thead><tr><th>Judul</th><th>Isi</th><th>Aksi</th></tr></thead><tbody>`; notifications.forEach((n, i) => { t += `<tr><td>${n.Judul}</td><td>${n.Isi}</td><td><button onclick="openNotificationForm('edit',${i})">Edit</button><button onclick="deleteNotification(${i})">Hapus</button></td></tr>` }); t += `</tbody></table>`; c.innerHTML = t + '<button onclick="openNotificationForm(\'add\')">Tambah</button> <button class="btn-save" onclick="saveDataToSheet(event, \'Notifikasi\')">Simpan ke Sheet</button>'; }
    window.openNotificationForm = (m, i = null) => { const n = m === 'edit' ? notifications[i] : { Judul: '', Isi: '' }; adminFormModal.querySelector('h3').textContent = m === 'edit' ? 'Edit Notif' : 'Tambah'; adminFormModal.querySelector('#admin-form-content').innerHTML = `<div class="form-group"><label>Judul</label><input id="form-judul" value="${n.Judul}"></div><div class="form-group"><label>Isi</label><textarea id="form-isi">${n.Isi}</textarea></div>`; adminFormModal.querySelector('#admin-form-save-btn').onclick = () => saveNotificationForm(m, i); adminFormModal.style.display = 'flex'; };
    function saveNotificationForm(m, i) { const uN = { Judul: document.getElementById('form-judul').value, Isi: document.getElementById('form-isi').value }; if (m === 'edit') { notifications[i] = uN; } else { notifications.push(uN); } adminFormModal.style.display = 'none'; renderAdminNotifications(); };
    window.deleteNotification = (i) => { if (confirm(`Hapus ${notifications[i].Judul}?`)) { notifications.splice(i, 1); renderAdminNotifications(); } };
    window.saveDataToSheet = async (event, s) => { const b = event.target; b.disabled = true; b.textContent = 'Menyimpan...'; let d, h; if (s === 'Produk') { d = allProducts; h = ['Nama', 'Kategori', 'Harga', 'Gambar', 'Variasi']; } else { d = notifications; h = ['Judul', 'Isi']; } const a = d.map(o => h.map(hd => o[hd] || '')); try { const r = await fetch(CONFIG.SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'saveSheetData', sheetName: s, data: a }) }); const rs = await r.json(); if (rs.status !== 'success') throw new Error(rs.message); alert(`${s} berhasil disimpan!`); } catch (e) { alert(`Gagal: ${e.message}`); } finally { b.disabled = false; b.textContent = 'Simpan ke Sheet'; } };
    window.printOrderReceipt = (orderId) => {
        const rows = allHistory.filter(row => String(row.ID_Pesanan) === String(orderId));
        if (!rows.length) { alert('Data pesanan tidak ditemukan.'); return; }

        const first = rows[0];
        const money = value => `Rp ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
        const esc = value => String(value ?? '-').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
        const total = rows.reduce((sum, row) => sum + (Number(row.TotalHarga) || 0), 0);
        const rawDate = first.Timestamp ? new Date(first.Timestamp) : new Date();
        const date = rawDate.toLocaleDateString('id-ID', { day:'2-digit', month:'2-digit', year:'numeric' });
        const time = rawDate.toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false });
        const noteRaw = String(first.Catatan || '');
        const isQris = /qris/i.test(noteRaw);
        const payment = isQris ? 'QRIS' : (/whatsapp|wa/i.test(noteRaw) ? 'WhatsApp' : 'Tidak dicantumkan');
        const note = noteRaw.replace(/^Pembayaran via QRIS\.\s*Catatan Pembeli:\s*/i, '').trim();
        const rowsHtml = rows.map((row, index) => {
            const qty = Number(row.Qty) || 0;
            const storedPrice = Number(row.Harga) || 0;
            const subtotal = Number(row.TotalHarga) || 0;
            const price = storedPrice > 0 ? storedPrice : (qty > 0 && subtotal > 0 ? subtotal / qty : 0);
            return `<tr>
                <td class="num">${index + 1}</td>
                <td class="product"><strong>${esc(row.NamaProduk)}</strong>${row.Variasi ? `<small>${esc(row.Variasi)}</small>` : ''}</td>
                <td class="qty">${qty}</td>
                <td class="price">${money(price)}</td>
                <td class="subtotal">${money(subtotal)}</td>
            </tr>`;
        }).join('');
        const phone = String(CONFIG.WHATSAPP_NUMBER || '').replace(/^62/, '0');
        const printWindow = window.open('', '_blank', 'width=520,height=900');
        if (!printWindow) { alert('Popup diblokir. Izinkan popup untuk mencetak struk.'); return; }

        printWindow.document.write(`<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Struk HYRASTORE #${esc(orderId)}</title>
<style>
@page{size:80mm auto;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#eee;color:#111;font-family:Arial,Helvetica,sans-serif}
body{width:80mm;max-width:100%;margin:0 auto;background:#fff}
.receipt{position:relative;background:#fff;padding:13mm 4mm 8mm;min-height:180mm;overflow:hidden}
.edge{position:absolute;left:0;right:0;height:5px;background:linear-gradient(135deg,#111 25%,transparent 25%) 0 0/12px 10px,linear-gradient(225deg,#111 25%,transparent 25%) 0 0/12px 10px}
.edge.top{top:0}.edge.bottom{bottom:0;transform:rotate(180deg)}
.brand{text-align:center;padding:3mm 0 5mm}
.brandline{font-size:23px;line-height:1.05;font-weight:900;letter-spacing:-1px}
.brandline span{display:block;font-size:16px;letter-spacing:1px}
.brand-sub{font-size:10px;font-weight:700;letter-spacing:2px;margin-top:5px}
.phone{font-size:11px;letter-spacing:3px;font-weight:700;margin-top:5px}
.store-title{display:flex;align-items:center;gap:8px;margin:4mm 0 2mm;font-size:24px;font-weight:900;letter-spacing:3px}
.store-title:before,.store-title:after{content:"";height:2px;background:#111;flex:1}
.thanks-top{text-align:center;font-size:13px;margin:0 0 4mm}
.ribbon{background:#111;color:#fff;border-radius:7px;text-align:center;font-size:18px;font-weight:900;letter-spacing:1px;padding:8px 4px;margin:0 0 4mm}
.dash{border-top:2px dashed #111;margin:3mm 0}
.meta{font-size:12px;line-height:1.8}
.meta-row{display:flex;justify-content:space-between;gap:8px}
.meta-row strong{text-align:right}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px;margin-top:3mm}
thead{background:#111;color:#fff}
th{padding:7px 2px;font-size:10px}
td{padding:8px 2px;vertical-align:top;border-bottom:1px dashed #777;overflow-wrap:anywhere}
.num{width:7%;text-align:center}.product{width:34%}.qty{width:8%;text-align:center}.price{width:23%;text-align:right}.subtotal{width:28%;text-align:right}
.product small{display:block;font-size:9px;margin-top:3px}
.total{text-align:right;font-size:20px;font-weight:900;padding:4mm 0 2mm}
.payment{font-size:12px;line-height:1.8}
.qris{margin:5mm auto 2mm;border:2px solid #111;border-radius:8px;padding:7px 10px;display:flex;align-items:center;justify-content:center;gap:8px;max-width:62mm;font-weight:900}
.qris-mark{font-size:21px;letter-spacing:-2px}.qris-text{font-size:11px;line-height:1.2;border-left:2px solid #111;padding-left:8px}
.note{font-size:11px;margin-top:3mm;overflow-wrap:anywhere}
.footer{text-align:center;margin-top:7mm;font-size:13px;font-weight:700;font-style:italic;line-height:1.7}
.footer .thanks{font-size:19px}
.food-art{display:flex;justify-content:space-around;align-items:center;font-size:30px;margin-top:5mm}
.print-actions{display:flex;gap:8px;padding:10px;background:#eee;position:sticky;top:0;z-index:20}
.print-actions button{flex:1;border:0;border-radius:6px;padding:11px;background:#111;color:white;font-weight:700}
.receipt{isolation:isolate}
.receipt-watermark{position:absolute;inset:0;z-index:5;pointer-events:none;display:flex;align-items:center;justify-content:center;overflow:hidden}
.receipt-watermark span{display:block;transform:rotate(-28deg);font-size:22px;font-weight:900;letter-spacing:3px;color:#111;opacity:.105;white-space:nowrap;border-top:2px solid rgba(0,0,0,.10);border-bottom:2px solid rgba(0,0,0,.10);padding:8px 0;text-align:center;width:150%}
.receipt>*:not(.receipt-watermark){position:relative;z-index:1}
.receipt>.edge{z-index:2}
@media screen{body{margin:12px auto;box-shadow:0 2px 18px #999}.receipt{min-height:0}}
@media print{
  html,body{width:80mm!important;background:#fff!important;color:#111!important}
  *,*::before,*::after{
    -webkit-print-color-adjust:exact!important;
    print-color-adjust:exact!important;
  }
  .receipt{padding-top:8mm;min-height:0;background:#fff!important;color:#111!important}
  .ribbon,thead,.qris{background:#111!important;color:#fff!important}
  .print-actions{display:none!important}
  .edge{position:fixed}
  .dash,td{border-color:#111!important}
}
</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js"></script>
<script>
function downloadReceiptImage(){
  const target=document.querySelector('.receipt');
  if(!target){alert('Area struk tidak ditemukan.');return;}
  if(typeof html2canvas!=='function'){alert('Fitur gambar membutuhkan koneksi internet. Muat ulang halaman lalu coba lagi.');return;}
  const button=document.getElementById('download-image-btn');
  button.disabled=true;button.textContent='Menyiapkan gambar...';
  html2canvas(target,{scale:3,backgroundColor:'#ffffff',useCORS:true,logging:false,windowWidth:target.scrollWidth,windowHeight:target.scrollHeight})
    .then(canvas=>{
      canvas.toBlob(blob=>{
        if(!blob){alert('Gagal membuat gambar.');return;}
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');a.href=url;a.download='HYRASTORE-STRUK-${esc(orderId)}.png';
        document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1500);
      },'image/png');
    })
    .catch(err=>{console.error(err);alert('Gagal membuat gambar struk. Coba muat ulang halaman.');})
    .finally(()=>{button.disabled=false;button.textContent='Download Gambar';});
}
</script></head><body>
<div class="print-actions"><button onclick="window.print()">Cetak Struk</button><button id="download-image-btn" onclick="downloadReceiptImage()">Download Gambar</button><button onclick="window.close()">Tutup</button></div>
<main class="receipt">
<div class="edge top"></div>
<div class="receipt-watermark" aria-hidden="true"><span>HYRASTORE • BUKTI PESANAN • ${esc(orderId)}</span></div>
<header class="brand">
  <div class="brand-sub">DAPUR DOA UMI × RISOLES HYRA</div>
  <div class="phone">${esc(phone || 'Kontak toko')}</div>
</header>
<div class="store-title"><span>HYRASTORE</span></div>
<p class="thanks-top">Terima kasih telah berbelanja</p>
<div class="ribbon">STRUK PESANAN</div>
<div class="dash"></div>
<section class="meta">
  <div class="meta-row"><span>ID Pesanan</span><strong>${esc(orderId)}</strong></div>
  <div class="meta-row"><span>Tanggal</span><strong>${esc(date)}</strong></div>
  <div class="meta-row"><span>Waktu</span><strong>${esc(time)}</strong></div>
  <div class="meta-row"><span>Status</span><strong>${esc(first.Status || 'Pesanan')}</strong></div>
</section>
<div class="dash"></div>
<table><thead><tr><th class="num">No</th><th class="product">Produk</th><th class="qty">Qty</th><th class="price">Harga</th><th class="subtotal">Subtotal</th></tr></thead><tbody>${rowsHtml}</tbody></table>
<div class="dash"></div>
<div class="total">TOTAL : ${money(total)}</div>
<div class="dash"></div>
<section class="payment">
  <div><strong>Pembayaran :</strong> ${esc(payment)}</div>
  <div class="note"><strong>Catatan :</strong> ${esc(note || '-')}</div>
</section>
${isQris ? `<div class="qris"><span class="qris-mark">QRIS</span><span class="qris-text">Pembayaran<br>Digital Nasional</span></div>` : ''}
<div class="footer"><div class="thanks">Terima kasih 🙏</div><div>Selamat menikmati!</div></div>
<div class="food-art"><span>🥟</span><span>🍗</span></div>
<div class="edge bottom"></div>
</main></body></html>`);
        printWindow.document.close();
    };

    function renderAdminOrders() { const nC = document.getElementById('tab-transaksi'), fC = document.getElementById('tab-pesanan'); nC.innerHTML = ''; fC.innerHTML = '<h3>Selesai</h3><div id="completed-orders"></div><h3>Batal</h3><div id="canceled-orders"></div>'; const o = allHistory.reduce((a, i) => { a[i.ID_Pesanan] = a[i.ID_Pesanan] || []; a[i.ID_Pesanan].push(i); return a; }, {}); if (Object.keys(o).length === 0) { nC.innerHTML = '<p>Belum ada pesanan.</p>'; fC.querySelector('#completed-orders').innerHTML = '<p>Belum ada riwayat pesanan.</p>'; fC.querySelector('#canceled-orders').innerHTML = '<p>Belum ada riwayat pesanan.</p>'; return; } const sO = Object.keys(o).sort((a, b) => b - a); let n = 0, c = 0, x = 0; for (const oId of sO) { const i = o[oId], fI = i[0], s = fI.Status; let t = 0; let iH = ''; i.forEach(it => { t += it.TotalHarga; iH += `<div style="font-size:0.9em;">- ${it.NamaProduk} ${it.Variasi ? `(${it.Variasi})` : ''} x ${it.Qty}</div>`; }); const oC = document.createElement('div'); oC.className = 'order-card'; oC.style = "background:var(--card-bg);border:1px solid var(--border-color);border-radius:10px;padding:15px;margin-bottom:15px;"; oC.innerHTML = `<div style="font-weight:bold;margin-bottom:10px;display:flex;justify-content:space-between;"><span>ID: ${oId}</span><span style="font-size:0.8em">${new Date(fI.Timestamp).toLocaleString('id-ID')}</span></div><div>${iH}</div><div style="margin-top:10px;border-top:1px dashed var(--border-color);padding-top:10px;"><div><strong>Catatan:</strong> ${fI.Catatan || '-'}</div><div><strong>Total Pesanan: Rp ${t.toLocaleString('id-ID')}</strong></div><div style="margin-top:10px;"><button class="btn-secondary" onclick="printOrderReceipt('${oId}')">Cetak Struk</button> ${s === 'Baru' ? `<button class="btn-save" onclick="handleOrderStatusUpdate(event,'${oId}','Selesai')">Selesai</button><button class="btn-danger" onclick="handleOrderStatusUpdate(event,'${oId}','Batal')">Batal</button>` : `Status: <strong>${s}</strong>`}</div></div>`; if (s === 'Baru') { nC.appendChild(oC); n++; } else if (s === 'Selesai') { document.getElementById('completed-orders').appendChild(oC); c++; } else if (s === 'Batal') { document.getElementById('canceled-orders').appendChild(oC); x++; } } if (n === 0) nC.innerHTML = '<p>Tidak ada pesanan baru.</p>'; if (c === 0) document.getElementById('completed-orders').innerHTML = '<p>Tidak ada.</p>'; if (x === 0) document.getElementById('canceled-orders').innerHTML = '<p>Tidak ada.</p>'; }
    window.handleOrderStatusUpdate = async (e, o, n) => { if (!confirm(`Yakin ubah status?`)) return; const button=e.currentTarget || e.target; button.disabled = true; try { const r = await fetch(CONFIG.SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'updateOrderStatus', orderId: o, newStatus: n }) }); const rs = await r.json(); if (rs.status !== 'success') throw new Error(rs.message); allHistory.forEach(i => { if (i.ID_Pesanan == o) i.Status = n }); bestSellerRows = calculateBestSellerRows(allHistory); writeBestSellerCache(bestSellerRows); renderBestSellers(bestSellerRows); renderAdminDashboard(); renderAdminOrders(); } catch (err) { alert('Gagal update status'); } finally { button.disabled = false; } };
    
    const themeToggleBtn = document.getElementById('theme-toggle');
    themeToggleBtn.addEventListener('click', () => {
        document.body.classList.toggle('dark-mode');
        try { localStorage.setItem('hyra_theme', document.body.classList.contains('dark-mode') ? 'dark' : 'light'); } catch (_) {}
        const isDarkMode = document.body.classList.contains('dark-mode');
        themeToggleBtn.innerHTML = isDarkMode
            ? `<svg class="top-action-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>`
            : `<svg class="top-action-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.7 8.7 0 1 0 20.2 15.1Z"/><path d="m16.8 3 .5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5.5-1.4Z"/></svg>`;
    });
    const productSearchInput = document.getElementById('product-search');
    const clearProductSearchButton = document.getElementById('clear-product-search');
    if (productSearchInput) {
        productSearchInput.addEventListener('input', () => {
            const value = productSearchInput.value;
            window.clearTimeout(searchRenderTimer);
            searchRenderTimer = window.setTimeout(() => renderProducts(activeCategory, value), 65);
        });
    }
    if (clearProductSearchButton) {
        clearProductSearchButton.addEventListener('click', () => {
            if (productSearchInput) { productSearchInput.value = ''; productSearchInput.focus(); }
            renderProducts(activeCategory, '');
        });
    }
    document.getElementById('admin-icon-container').addEventListener('click', showAdminPanel);
    const setActiveBottomNav = (activeId) => {
        document.querySelectorAll('.bottom-nav .nav-item').forEach(item => {
            const active = item.id === activeId;
            item.classList.toggle('active-nav', active);
            item.setAttribute('aria-current', active ? 'page' : 'false');
        });
    };
    const closeNavigationOverlays = () => {
        document.querySelectorAll('.modal').forEach(modal => { modal.style.display = 'none'; });
    };
    const openHomeTab = () => {
        closeNavigationOverlays();
        setActiveBottomNav('home-btn');
        mainContent.style.display = 'block';
        adminPage.style.display = 'none';
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    const openCartTab = () => {
        closeNavigationOverlays();
        setActiveBottomNav('cart-btn');
        updateCartUI();
        document.getElementById('cart-modal').style.display = 'flex';
    };
    const openInfoTab = () => {
        closeNavigationOverlays();
        setActiveBottomNav('notif-btn');
        document.getElementById('notification-content').innerHTML = notifications.length > 0 ? notifications.map(n => `<h3>${n.Judul}</h3><p>${n.Isi}</p><hr>`).join('') : '<p>Tidak ada info.</p>';
        document.getElementById('notification-modal').style.display = 'flex';
    };
    document.getElementById('home-btn').addEventListener('click', openHomeTab);
    document.getElementById('cart-btn').addEventListener('click', openCartTab);
    document.getElementById('notif-btn').addEventListener('click', openInfoTab);

    // Swipe horizontally across the dock to switch tabs without closing the current panel first.
    const bottomDock = document.querySelector('.bottom-nav');
    let dockTouchStartX = 0;
    let dockTouchStartY = 0;
    let dockSwipeHandled = false;
    bottomDock?.addEventListener('touchstart', event => {
        const touch = event.changedTouches[0];
        dockTouchStartX = touch.clientX;
        dockTouchStartY = touch.clientY;
        dockSwipeHandled = false;
    }, { passive: true });
    bottomDock?.addEventListener('touchend', event => {
        const touch = event.changedTouches[0];
        const dx = touch.clientX - dockTouchStartX;
        const dy = touch.clientY - dockTouchStartY;
        if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
        dockSwipeHandled = true;
        const tabs = ['home-btn', 'cart-btn', 'notif-btn'];
        const activeIndex = Math.max(0, tabs.indexOf(document.querySelector('.bottom-nav .nav-item.active-nav')?.id || 'home-btn'));
        const nextIndex = Math.min(tabs.length - 1, Math.max(0, activeIndex + (dx < 0 ? 1 : -1)));
        if (nextIndex !== activeIndex) ({ 'home-btn': openHomeTab, 'cart-btn': openCartTab, 'notif-btn': openInfoTab })[tabs[nextIndex]]();
        setTimeout(() => { dockSwipeHandled = false; }, 80);
    }, { passive: true });
    bottomDock?.addEventListener('click', event => {
        if (dockSwipeHandled) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    document.querySelectorAll('.bottom-nav .nav-item').forEach(item => {
        item.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); item.click(); }
        });
    });
    document.getElementById('add-to-cart-btn').addEventListener('click', handleAddToCart);
    document.getElementById('order-whatsapp-btn').addEventListener('click', sendOrder);
    document.getElementById('order-qris-btn').addEventListener('click', showQrisModal);
    document.getElementById('send-proof-btn').addEventListener('click', sendTransferProof); // Listener untuk tombol baru
    document.getElementById('cart-items-list').addEventListener('click', e => { if (e.target.classList.contains('qty-btn')) { const i = parseInt(e.target.dataset.index); const c = parseInt(e.target.dataset.change); updateCartQuantity(i, c); } });
    document.getElementById('close-modal-btn').addEventListener('click', () => document.getElementById('product-modal').style.display = 'none');
    document.getElementById('close-cart-btn').addEventListener('click', () => document.getElementById('cart-modal').style.display = 'none');
    document.getElementById('close-notif-btn').addEventListener('click', () => document.getElementById('notification-modal').style.display = 'none');
    document.getElementById('admin-form-close-btn').addEventListener('click', () => document.getElementById('admin-form-modal').style.display = 'none');
    document.getElementById('close-qris-btn').addEventListener('click', () => document.getElementById('qris-modal').style.display = 'none');


    window.addEventListener('resize', adjustCategoryAlignment);
    updateCartUI();
    initializeFromCache();
});
