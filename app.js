const { createApp, ref, computed, onMounted, onBeforeUnmount, nextTick, watch } = Vue;

createApp({
  components: window.TravelFlightUI.components,
  setup() {
    const API_URL = window.TRAVEL_CONFIG?.API_URL || '';
    const GOOGLE_MAPS_API_KEY = window.TRAVEL_CONFIG?.GOOGLE_MAPS_API_KEY || '';
    const APP_VERSION = window.TRAVEL_CONFIG?.APP_VERSION || '261210';
    // 這些模組必須在 app.js 之前同步載入；缺任何一個都無法運作，直接中止比在執行期才報錯好追。
    [
      'TravelUtils', 'TravelApi', 'TravelCache', 'TravelItinerary',
      'TravelHotels', 'TravelMaps', 'TravelExpenses', 'TravelWeather', 'TravelPlaces', 'TravelExport',
      'TravelProbeSearch', 'TravelSyncQueue', 'TravelSyncDebug', 'TravelPersonalLedger', 'TravelIcons', 'TravelFlights'
    ].forEach((name) => {
      if (!window[name]) throw new Error(`缺少必要模組 ${name}，請確認 index.html 的載入順序`);
    });
    const TravelUtils = window.TravelUtils;
    const TravelApi = window.TravelApi.create({ apiUrl: API_URL });
    const TravelCache = window.TravelCache;
    const TravelItinerary = window.TravelItinerary;
    const TravelHotels = window.TravelHotels;
    const TravelMaps = window.TravelMaps;
    const TravelExpenses = window.TravelExpenses;
    const TravelWeather = window.TravelWeather;
    const TravelPlaces = window.TravelPlaces;
    const TravelExport = window.TravelExport;
    const TravelProbeSearch = window.TravelProbeSearch;
    const TravelSyncQueue = window.TravelSyncQueue;
    const TravelSyncDebug = window.TravelSyncDebug;
    const TravelPersonalLedger = window.TravelPersonalLedger;
    const TravelFlights = window.TravelFlights;
    const { renderIcon, getNavIcon, getTripIcon, getItineraryTypeIcon } = window.TravelIcons;

    const {
      normalizeManualEntry,
      buildPersonalLedgerEntries,
      buildPersonalLedgerCategoryAnalysis,
      persistedLedgerPeople,
      applyManualEntryRollback,
      rebaseManualEntryJobs,
      personalLedgerOwnerKey,
      prepOwnerKey,
      resolveSelectedOwner
    } = TravelPersonalLedger;

    const {
      PUBLIC_ACCOUNT_NAME,
      expenseCategoryIcons,
      getExpenseCategoryIcon,
      normalizeCurrency,
      normalizeTripCurrencySettings,
      convertAmountToTwd,
      normalizeInvolved,
      formatInvolved,
      normalizeExpenseRecord,
      normalizePersonName,
      normalizeSharedWalletPeople,
      isSystemWalletPerson,
      filterActualPeople,
      isLegacyPublicAccountExpense,
      parseBooleanFlag,
      normalizeSharedWalletTransaction,
      formatSharedWalletUsers,
      expenseCreatedTime,
      recordCreatedDateLabel,
      walletTransactionDateLabel,
      filterSharedWalletRecords
    } = TravelExpenses;

    const { weatherCodeInfo, uvLevelLabel } = TravelWeather;

    const currentView = ref('lobby');
    const currentTrip = ref(null);
    const trips = ref([]);
    const newTripName = ref('');
    const newTripCity = ref('');
    const showCreateTripModal = ref(false);
    const isCreatingTrip = ref(false);
    const cloneSourceTripId = ref('');
    const isCloningItinerary = ref(false);

    const currentTab = ref('itinerary');
    const dayViewMode = ref('list');
    const moneyDisplayMode = ref('personal');
    const isDayMapView = () => currentTab.value === 'itinerary' && dayViewMode.value === 'map';
    const isLoading = ref(false);
    const syncStatus = ref('synced');
    const syncMessage = ref('');
    const pendingSyncQueue = ref([]);
    const isFlushingQueue = ref(false);
    const showSyncDebugModal = ref(false);
    const syncDebugEntries = ref([]);
    const isAddingPlace = ref(false);
    const isAddingExpense = ref(false);
    const isSavingSharedWallet = ref(false);
    const isSavingPersonalLedger = ref(false);
    const isUpdatingSharedWalletSetting = ref(false);
    const isRefreshingMoney = ref(false);

    const currentDay = ref(1);
    const manualTotalDays = ref(1);
    const todayKey = ref('');
    let todayRefreshTimer = null;
    let moneyRefreshTimer = null;
    let syncRetryTimer = null;
    let mutationWriteChain = Promise.resolve();
    let pendingMutationWrites = 0;
    let mutationRevision = 0;
    let tripFetchRevision = 0;
    let pendingQueueFlushPromise = null;
    let debugTitleClickCount = 0;
    let debugTitleClickTimer = null;
    let lastMoneyRefreshAt = 0;
    let financeReadType = 'tripFinance';
    const MONEY_REFRESH_INTERVAL_MS = 60 * 1000;
    const MONEY_REFRESH_THROTTLE_MS = 15 * 1000;
    const SYNC_RETRY_INTERVAL_MS = 30 * 1000;
    const SYNC_MAX_AUTO_RETRIES = 3;

    const people = ref([]);
    const ledgerPeople = computed(() => persistedLedgerPeople(people.value));
    const itinerary = ref([]);
    const expenses = ref([]);
    const sharedWalletTransactions = ref([]);
    const personalLedgerManualEntries = ref([]);
    const hotels = ref([]);
    const flights = ref([]);
    const positiveDay = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 1;
    const totalDays = computed({
      get: () => Math.max(
        manualTotalDays.value,
        itinerary.value.reduce((max, item) => Math.max(max, positiveDay(item.day)), 1),
        // Hotel days are inclusive: ending on Day X extends the tabs to X, not X + 1.
        hotels.value.reduce((max, hotel) => Math.max(max, positiveDay(hotel.start_day), positiveDay(hotel.end_day)), 1),
        TravelFlights.maxFlightDay(flights.value, currentTrip.value)
      ),
      set: value => { manualTotalDays.value = positiveDay(value); }
    });
    const flightMeta = ref(null);
    const flightCountry = ref(TravelFlights.countryFromCity(''));
    const showFlightsTab = computed(() => Boolean(currentTrip.value && flightCountry.value.eligible));
    const flightBackendReady = computed(() => flightMeta.value?.supported === true && flightMeta.value?.writeReady === true);
    const flightSchemaWarning = computed(() => flightMeta.value?.schemaWarning || (flightMeta.value?.supported ? '' : '航班後端尚未更新，請先部署 Apps Script 航班版本。'));
    const isSavingFlight = ref(false);
    const showFlightModal = ref(false);
    const flightForm = ref(TravelFlights.flightToForm());
    const flightError = ref('');
    const flightPageError = ref('');
    const focusedFlightId = ref('');
    let flightEditorTripId = '';
    let flightEditingId = '';
    let flightDataRevision = 0;
    let flightCountryGeneration = 0;
    const flightFailuresByTrip = new Map();
    const alternatives = ref([]); // 舊版備案表保留但不再使用；新版備案改存在 itinerary.is_alternative

    const newPlace = ref('');
    const newTime = ref('');
    const newPlaceType = ref('景點');
    const newNote = ref('');
    const newPerson = ref('');
    const defaultRegistrationDate = () => recordCreatedDateLabel({ created_at: new Date().toISOString() }).replaceAll('/', '-');
    const newExpense = ref({ date: defaultRegistrationDate(), title: '', amount: '', currency: 'TWD', payer: '', involved: [], category: '飲食' });
    const walletEntryMode = ref('deposit');
    const createEmptyPersonalLedgerEntry = () => ({
      date: defaultRegistrationDate(),
      title: '',
      amount: '',
      currency: 'TWD',
      category: '飲食',
      note: ''
    });
    const selectedLedgerOwner = ref('');
    const newPersonalLedgerEntry = ref(createEmptyPersonalLedgerEntry());
    const newSharedWalletDeposit = ref({ date: defaultRegistrationDate(), person: '', amount: '', currency: 'TWD', note: '' });
    const newSharedWalletPayment = ref({ date: defaultRegistrationDate(), title: '', amount: '', currency: 'TWD', persons: [], category: '飲食', note: '' });
    const currencyOptions = Object.freeze([
      { value: 'TWD', label: '台幣 (TWD)' },
      { value: 'FOREIGN', label: '外幣' }
    ]);
    const foreignCurrencyOptions = Object.freeze(['KRW', 'JPY', 'USD', 'EUR', 'CNY', 'THB', 'SGD', 'HKD']);
    const foreignCurrency = ref('');
    const foreignToTwdRate = ref('');
    const isSavingCurrencySettings = ref(false);
    const categories = window.TravelExpenses.EXPENSE_CATEGORIES;
    const itineraryTypes = window.TravelItinerary.ITINERARY_TYPES;

    const searchResults = ref([]);
    const translatedSearchHint = ref('');
    const isSearching = ref(false);
    const isResolvingMapUrl = ref(false);
    const mapUrlResolveError = ref('');
    const mapUrlProvider = ref('');
    const isCoordinateMode = ref(false);
    const resolvedCoordName = ref('');
    const selectedLat = ref(null);
    const selectedLng = ref(null);
    const selectedPlaceData = ref(null);

    const mapDisplayFilter = ref('all');
    const MAP_HOTELS_KEY = 'travel_map_hotels';
    const MAP_AIRPORTS_KEY = 'travel_map_airports';
    const MAP_ALTERNATIVES_KEY = 'travel_map_alternatives';
    const showMapHotels = ref(TravelCache.readJSON(MAP_HOTELS_KEY, true) !== false);
    const showMapAirports = ref(TravelCache.readJSON(MAP_AIRPORTS_KEY, true) !== false);
    const showMapAlternatives = ref(TravelCache.readJSON(MAP_ALTERNATIVES_KEY, true) !== false);
    const airportMapLocations = ref({});
    const pendingAirportMapLookups = new Map();
    const isMapReady = ref(false);
    const mapLoadStatus = ref('idle');
    let mapLoadPromise = null;
    const mapLocatorOpen = ref(false);
    const selectedMapPoint = ref(null);
    const probeSearchOpen = ref(false);
    const probeQuery = ref('');
    const probeResults = ref([]);
    const probeIsSearching = ref(false);
    const probePlace = ref(null);
    const tripWeather = ref({ status: 'idle' });
    // 整趟天氣一覽：每天一格，沒有資料的日子 weather 為 null（留白）。
    const tripForecast = ref([]);
    let mapInstance = null;
    let mapElementRef = null;
    let markers = [];
    let mapMarkerByPointKey = new Map();
    let lastMarkerSignature = '';   // updateMapMarkers() 的重建短路用；地圖重建時要清空
    let mapBounceTimer = null;
    let infoWindow = null;
    let autocompleteService = null;

    const newHotel = ref({ start_day: 1, end_day: 1 });
    const hotelSearchQuery = ref('');
    const hotelSearchResults = ref([]);
    const hotelIsSearching = ref(false);
    const hotelSelectedPlaceData = ref(null);
    const isAddingHotel = ref(false);
    const isDeletingHotel = ref(false);
    const showEditHotelModal = ref(false);
    const editHotelId = ref('');
    const editHotel = ref({ name: '', start_day: 1, end_day: 1, address: '' });
    const editHotelSearchQuery = ref('');
    const editHotelSearchResults = ref([]);
    const editHotelIsSearching = ref(false);
    const editHotelSelectedPlaceData = ref(null);
    const isSavingHotel = ref(false);

    const isDeletingAlternative = ref(false);
    const isPromotingAlternative = ref(false);

    const itineraryListEl = ref(null);
    const alternativeListEl = ref(null);
    let sortable = null;
    let alternativeSortable = null;

    const showDayModal = ref(false);
    const modalDay = ref(1);
    const dateInput = ref('');
    const swapTargetDay = ref(0);

    const showEditModal = ref(false);
    const editPlaceId = ref('');
    const editPlace = ref({
      name: '',
      type: '景點',
      time: '',
      message: '',
      day: 1,
      transport: { mode: '', number: '', terminal: '', seat: '', checkin: '' }
    });

    const showEditExpenseModal = ref(false);
    const editExpenseId = ref('');
    const editExpense = ref({ date: '', title: '', amount: '', currency: 'TWD', payer: '', involved: [], category: '飲食' });
    const isSavingExpense = ref(false);

    const showEditWalletModal = ref(false);
    const editWalletId = ref('');
    const editWallet = ref({
      type: 'payment', date: '', title: '', person: '',
      persons: [], amount: 0, currency: 'TWD', category: '飲食', note: ''
    });

    const showEditPersonalLedgerModal = ref(false);
    const editPersonalLedgerId = ref('');
    const editPersonalLedgerEntry = ref(createEmptyPersonalLedgerEntry());

    const generateId = TravelUtils.generateId;

    const readCookieValue = (key) => {
      const prefix = `${encodeURIComponent(key)}=`;
      const item = String(document.cookie || '')
        .split(';')
        .map(part => part.trim())
        .find(part => part.startsWith(prefix));
      if (!item) return '';
      try { return decodeURIComponent(item.slice(prefix.length)); } catch (_) { return ''; }
    };

    const readDeviceOwner = (key) => {
      try {
        return localStorage.getItem(key) || readCookieValue(key) || '';
      } catch (_) {
        return readCookieValue(key);
      }
    };

    const writeDeviceOwner = (key, value) => {
      const normalized = String(value || '').trim();
      if (!key || !normalized) return;
      try { localStorage.setItem(key, normalized); } catch (_) {}
      document.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(normalized)}; Max-Age=31536000; Path=/; SameSite=Lax`;
    };

    const syncLedgerOwnerSelection = () => {
      const tripId = currentTrip.value?.id;
      if (!tripId) {
        selectedLedgerOwner.value = '';
        return;
      }
      const key = personalLedgerOwnerKey(tripId);
      const owner = resolveSelectedOwner({
        storedOwner: readDeviceOwner(key),
        prepOwner: readDeviceOwner(prepOwnerKey(tripId)),
        people: ledgerPeople.value
      });
      selectedLedgerOwner.value = owner;
      if (owner) writeDeviceOwner(key, owner);
    };

    const selectLedgerOwner = (owner) => {
      const normalized = resolveSelectedOwner({ storedOwner: owner, prepOwner: '', people: ledgerPeople.value });
      selectedLedgerOwner.value = normalized;
      if (normalized && currentTrip.value?.id) {
        writeDeviceOwner(personalLedgerOwnerKey(currentTrip.value.id), normalized);
      }
    };

    const syncCurrencySettingsFromTrip = () => {
      const settings = normalizeTripCurrencySettings(currentTrip.value);
      foreignCurrency.value = settings.currency || '';
      foreignToTwdRate.value = settings.rate || '';
    };

    const getCurrentCurrencySettings = () => normalizeTripCurrencySettings({
      foreign_currency: foreignCurrency.value,
      foreign_to_twd_rate: foreignToTwdRate.value
    });

    const getTransactionCurrencyLabel = (record) => {
      if (normalizeCurrency(record?.currency) === 'TWD') return 'TWD';
      return normalizeTripCurrencySettings(currentTrip.value).currency || '外幣';
    };

    const formatNumber = (value) => {
      const number = Number(value) || 0;
      return new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 }).format(number);
    };

    const formatTransactionAmount = (record) => {
      const currency = normalizeCurrency(record?.currency);
      const amount = Number(record?.amount) || 0;
      if (currency === 'TWD') return `NT$${formatNumber(amount)}`;
      return `${getTransactionCurrencyLabel(record)} ${formatNumber(amount)} ≈ NT$${formatNumber(convertAmountToTwd(record, currentTrip.value))}`;
    };

    const validateTransactionCurrency = (currency) => {
      if (normalizeCurrency(currency) === 'TWD') return true;
      const settings = getCurrentCurrencySettings();
      if (!settings.currency || settings.rate <= 0) {
        alert('請先到設定填寫外幣代碼與匯率，再新增外幣分帳。');
        return false;
      }
      return true;
    };

    const isKoreaCity = (city) => {
      const s = String(city || '').trim().toLowerCase();
      const koreaKeywords = [
        '韓國', '首爾', '釜山', '濟州', '大邱', '仁川', '水原', '江南', '明洞', '弘大',
        'seoul', 'busan', 'jeju', 'daegu', 'incheon', 'suwon', 'gangnam', 'myeongdong', 'hongdae', 'korea'
      ];
      return koreaKeywords.some(k => s.includes(k.toLowerCase()));
    };

    const isKoreaTrip = computed(() => isKoreaCity(currentTrip.value?.city || ''));

    const cloneSourceTrips = computed(() => {
      const currentId = String(currentTrip.value?.id || '');
      return trips.value.filter(trip => String(trip.id || '') !== currentId);
    });

    const getTripTranslateTarget = () => {
      const city = String(currentTrip.value?.city || '').trim().toLowerCase();
      if (isKoreaCity(city)) return { code: 'ko', label: '韓文' };
      const japanKeywords = ['日本', '東京', '大阪', '京都', '奈良', '札幌', '沖繩', '福岡', '名古屋', 'japan', 'tokyo', 'osaka', 'kyoto', 'nara', 'sapporo', 'okinawa', 'fukuoka', 'nagoya'];
      if (japanKeywords.some(k => city.includes(k.toLowerCase()))) return { code: 'ja', label: '日文' };
      const thaiKeywords = ['泰國', '曼谷', '清邁', '普吉', 'thailand', 'bangkok', 'chiang mai', 'phuket'];
      if (thaiKeywords.some(k => city.includes(k.toLowerCase()))) return { code: 'th', label: '泰文' };
      return null;
    };

    const translateSearchCache = new Map();
    const zhLabelCache = new Map();
    const FOREIGN_TITLE_RE = /[\u3131-\u318e\uac00-\ud7a3\u3040-\u30ff\u0e00-\u0e7f]/;
    const CJK_TITLE_RE = /[\u4e00-\u9fff]/;

    const translatePlaceKeyword = async (keyword) => {
      const target = getTripTranslateTarget();
      const q = String(keyword || '').trim();
      if (!target || !q) return { keyword: q, translated: '', target };

      const city = String(currentTrip.value?.city || '').trim();
      const sourceText = city && !q.includes(city) ? `${q} ${city}` : q;
      const key = `${target.code}__${sourceText}`;
      if (translateSearchCache.has(key)) return translateSearchCache.get(key);

      try {
        const res = await apiGet({
          action: 'translate_place_keyword',
          text: sourceText,
          target: target.code
        });
        const translated = String(res?.translatedText || '').trim();
        const out = {
          keyword: translated || sourceText,
          translated,
          target,
          detectedSourceLanguage: res?.detectedSourceLanguage || ''
        };
        translateSearchCache.set(key, out);
        return out;
      } catch (err) {
        console.warn('translatePlaceKeyword failed:', err);
        return { keyword: sourceText, translated: '', target };
      }
    };

    const cleanLabelText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const hasForeignTitle = (value) => FOREIGN_TITLE_RE.test(String(value || ''));
    const hasChineseTitle = (value) => CJK_TITLE_RE.test(String(value || ''));

    const translateTitleToChinese = async (title) => {
      const key = cleanLabelText(title);
      if (!key || !hasForeignTitle(key)) return '';
      if (zhLabelCache.has(key)) return zhLabelCache.get(key);

      try {
        const res = await apiGet({
          action: 'translate_place_keyword',
          text: key,
          target: 'zh-TW'
        });
        const translated = cleanLabelText(res?.translatedText || res?.text || res?.translation || '');
        const out = translated && translated !== key && (hasChineseTitle(translated) || !hasForeignTitle(translated))
          ? translated
          : '';
        zhLabelCache.set(key, out);
        return out;
      } catch (err) {
        console.warn('translateTitleToChinese failed:', err);
        return '';
      }
    };

    const getPlacePredictionsAsync = async (request) => {
      if (!window.google || !window.google.maps) await loadGoogleMaps();
      if (!window.google || !google.maps?.places?.AutocompleteService) return [];
      if (!autocompleteService) autocompleteService = new google.maps.places.AutocompleteService();

      return await new Promise((resolve) => {
        autocompleteService.getPlacePredictions(request, (predictions, status) => {
          if (status === google.maps.places.PlacesServiceStatus.OK && predictions) {
            resolve(predictions);
          } else {
            resolve([]);
          }
        });
      });
    };

    const mergePredictions = TravelPlaces.mergePredictions;
    let mapUrlResolveGeneration = 0;

    const mapUrlCoordinate = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const coordinate = Number(value);
      return Number.isFinite(coordinate) ? coordinate : null;
    };

    const resetMapUrlResolveState = () => {
      mapUrlResolveGeneration += 1;
      isResolvingMapUrl.value = false;
      mapUrlResolveError.value = '';
      mapUrlProvider.value = '';
    };

    const buildSharedMapUrlCandidate = (result, info = {}) => {
      const provider = result?.provider === 'naver' || info.provider === 'naver' ? 'naver' : 'google';
      const placeId = String(result?.placeId || '').trim();
      const name = String(result?.name || '').trim();
      const address = String(result?.address || '').trim();
      const recoveredCoords = provider === 'google'
        ? TravelPlaces.extractSharedMapCoordinates(result?.finalUrl, result?.originalUrl, info.url)
        : { lat: null, lng: null };
      const lat = mapUrlCoordinate(result?.lat) ?? recoveredCoords.lat;
      const lng = mapUrlCoordinate(result?.lng) ?? recoveredCoords.lng;
      const title = name || address || '地圖位置';

      return {
        source: provider,
        from_map_url: true,
        place_id: provider === 'naver'
          ? `naver_url_${placeId || `${lat}_${lng}`}`
          : placeId,
        description: address || title,
        address,
        roadAddress: address,
        lat,
        lng,
        structured_formatting: {
          main_text: title,
          secondary_text: address || (provider === 'naver' ? 'Naver Map 網址' : 'Google Maps 網址')
        }
      };
    };

    const resolveSharedMapUrlCandidate = async (info) => {
      const result = await apiGet({ action: 'resolve_map_url', url: info.url });
      if (result?.status === 'error') throw new Error(result.message || '網址解析失敗');
      const candidate = buildSharedMapUrlCandidate(result, info);
      const title = String(candidate?.structured_formatting?.main_text || '').trim();
      if (!candidate.place_id && !title && (candidate.lat === null || candidate.lng === null)) {
        throw new Error('無法解析地圖網址');
      }
      return { result, candidate };
    };

    const resolveSharedMapUrl = async (info) => {
      const generation = ++mapUrlResolveGeneration;
      isResolvingMapUrl.value = true;
      mapUrlResolveError.value = '';
      mapUrlProvider.value = info.provider;
      selectedPlaceData.value = null;
      searchResults.value = [];
      translatedSearchHint.value = '';

      try {
        const { result, candidate: mapUrlCandidate } = await resolveSharedMapUrlCandidate(info);
        if (generation !== mapUrlResolveGeneration) return;
        if (result?.status === 'error') throw new Error(result.message || '無法解析這個網址');

        const provider = result?.provider === 'naver' ? 'naver' : 'google';
        const placeId = String(result?.placeId || '').trim();
        const name = String(result?.name || '').trim();
        const address = String(result?.address || '').trim();
        const recoveredCoords = provider === 'google'
          ? TravelPlaces.extractSharedMapCoordinates(result?.finalUrl, result?.originalUrl, info.url)
          : { lat: null, lng: null };
        const lat = mapUrlCoordinate(result?.lat) ?? recoveredCoords.lat;
        const lng = mapUrlCoordinate(result?.lng) ?? recoveredCoords.lng;
        if (!placeId && !name && (lat === null || lng === null)) {
          throw new Error('無法從網址取得地點資訊');
        }

        const title = name || address || mapUrlCandidate.structured_formatting?.main_text || '地圖位置';
        if (provider === 'google' && isKoreaTrip.value) {
          if (lat === null || lng === null) {
            throw new Error('Google 地點缺少座標，無法核對 Naver 地點');
          }

          const lookupName = TravelPlaces.extractLikelyPlaceName(title);
          const naverCandidates = await naverPlaceCandidates(lookupName);
          if (generation !== mapUrlResolveGeneration) return;

          const matchedPlace = TravelPlaces.findNearbyPlaceCandidate(
            naverCandidates,
            { lat, lng }
          );
          if (!matchedPlace) {
            throw new Error('已解析 Google 地點，但找不到距離相符的 Naver 地點');
          }

          searchResults.value = [{
            ...matchedPlace,
            from_map_url: true,
            matched_from_google: true
          }];
          return;
        }

        searchResults.value = [mapUrlCandidate];
      } catch (err) {
        if (generation !== mapUrlResolveGeneration) return;
        console.warn('resolveSharedMapUrl failed:', err);
        mapUrlResolveError.value = err?.message || '無法解析這個網址';
      } finally {
        if (generation === mapUrlResolveGeneration) isResolvingMapUrl.value = false;
      }
    };

    const geocodePlaceCandidates = async (keyword, options = {}) => {
      const q = String(keyword || '').trim();
      if (!q) return [];
      if (!window.google || !window.google.maps) await loadGoogleMaps();
      if (!window.google || !google.maps?.Geocoder) return [];

      const city = String(currentTrip.value?.city || '').trim();
      const address = city && !q.includes(city) ? `${q} ${city}` : q;
      const geocoder = new google.maps.Geocoder();

      return await new Promise((resolve) => {
        geocoder.geocode(
          {
            address,
            ...(options.bounds ? { bounds: options.bounds } : {})
          },
          (results, status) => {
            if (status !== 'OK' || !Array.isArray(results)) {
              resolve([]);
              return;
            }

            const candidates = results.slice(0, 4).map((result) => {
              const firstComponent = result.address_components?.[0]?.long_name || '';
              const mainText = firstComponent || result.formatted_address || q;
              const lat = result.geometry?.location ? result.geometry.location.lat() : null;
              const lng = result.geometry?.location ? result.geometry.location.lng() : null;
              return {
                source: 'geocoder',
                place_id: result.place_id || `geocoder_${mainText}_${lat}_${lng}`,
                description: result.formatted_address || mainText,
                address: result.formatted_address || '',
                lat,
                lng,
                structured_formatting: {
                  main_text: mainText,
                  secondary_text: result.formatted_address || city || 'Google Maps'
                }
              };
            });

            resolve(candidates);
          }
        );
      });
    };

    // Naver 在地搜尋：韓國店家的涵蓋率與座標準確度都優於 Google，但只有韓國有資料。
    // openapi.naver.com 不回 CORS 標頭，一律經 Apps Script 的 naver_local_search 代打。
    const naverPlaceCandidates = async (keyword) => {
      if (!isKoreaTrip.value) return [];
      const q = String(keyword || '').trim();
      if (!q) return [];

      try {
        const res = await apiGet({ action: 'naver_local_search', keyword: q });
        const items = Array.isArray(res?.items) ? res.items : [];
        // 沒有 place_id 或座標的候選對後續流程沒有用，先濾掉。
        return items.filter(it => it?.place_id && it.lat != null && it.lng != null);
      } catch (err) {
        // Naver 掛掉只是少一組候選，不能讓整個搜尋失敗。
        console.warn('naverPlaceCandidates failed:', err);
        return [];
      }
    };

    // 備案與住宿搜尋沒有走翻譯流程，這裡先翻一次，Naver 吃韓文關鍵字命中率最高。
    const naverTranslatedCandidates = async (keyword) => {
      if (!isKoreaTrip.value) return [];
      const info = await translatePlaceKeyword(keyword);
      return await naverPlaceCandidates(String(info?.keyword || keyword || '').trim());
    };

    const isNaverPlace = (item) => String(item?.source || '') === 'naver'
      || /^naver_/.test(String(item?.place_id || ''));

    // Naver 已直接給韓文店名、道路名地址與 WGS84 座標，不必也不能再問 Google Place Details。
    // 卡片標題仍要中文，所以沿用既有的譯名快取把韓文店名翻成中文。
    const resolveNaverPlace = async (item) => {
      const nameKo = cleanLabelText(item?.name || item?.structured_formatting?.main_text || '');
      const zhName = await translateTitleToChinese(nameKo);
      return {
        placeId: String(item?.place_id || ''),
        displayName: zhName || nameKo,
        nameKo,
        address: item?.roadAddress || item?.address || '',
        // 空字串同樣要擋：Number('') 是 0，會變成幾內亞灣的座標。
        lat: item?.lat != null && item.lat !== '' ? Number(item.lat) : null,
        lng: item?.lng != null && item.lng !== '' ? Number(item.lng) : null
      };
    };

    const searchPlacesWithTranslation = async (q, options = {}) => {
      const target = getTripTranslateTarget();
      const baseReq = {
        input: q,
        language: 'zh-TW',
        ...(options.types ? { types: options.types } : {})
      };
      if (options.bounds) baseReq.bounds = options.bounds;

      const originalPredictions = await getPlacePredictionsAsync(baseReq);
      const geocodePredictions = await geocodePlaceCandidates(q, options);

      if (!target) {
        return { predictions: mergePredictions(originalPredictions, geocodePredictions), hint: '' };
      }

      const translatedInfo = await translatePlaceKeyword(q);
      const translatedKeyword = String(translatedInfo.keyword || '').trim();
      // Naver 只有韓國資料，關鍵字用翻譯後的韓文命中率最高。
      const naverPredictions = await naverPlaceCandidates(translatedKeyword || q);

      if (!translatedKeyword || translatedKeyword === q) {
        return {
          predictions: mergePredictions(naverPredictions, originalPredictions, geocodePredictions),
          hint: ''
        };
      }

      const translatedReq = {
        input: translatedKeyword,
        language: target.code,
        ...(options.types ? { types: options.types } : {})
      };
      if (options.bounds) translatedReq.bounds = options.bounds;

      const translatedPredictions = await getPlacePredictionsAsync(translatedReq);
      const translatedGeocodePredictions = await geocodePlaceCandidates(translatedKeyword, options);
      return {
        // 在地結果排最前面。
        predictions: mergePredictions(naverPredictions, translatedPredictions, originalPredictions, translatedGeocodePredictions, geocodePredictions),
        hint: translatedInfo.translated ? `翻譯搜尋：${translatedInfo.translated}` : ''
      };
    };

    const { pad2, toYMD, parseYMD, addDays, escapeHtml, linkifyMessage, formatTime, timeToNum } = TravelUtils;
    const refreshTodayKey = () => { todayKey.value = toYMD(new Date()); };


    const daysUntilTrip = (trip) => {
      const base = parseYMD(trip?.start_date);
      if (!base) return null;
      const today = parseYMD(todayKey.value || toYMD(new Date())) || new Date();
      today.setHours(12, 0, 0, 0);
      const diff = Math.ceil((base.getTime() - today.getTime()) / 86400000);
      return diff >= 0 ? diff : null;
    };

    const tripCountdownDays = (trip) => daysUntilTrip(trip);

    const tripCountdownLabel = (trip) => {
      const d = daysUntilTrip(trip);
      if (d == null) return '';
      return d === 0 ? '今天開始' : '天後開始';
    };

    const getTripDayForToday = (trip, totalDayCount = totalDays.value) => {
      const base = parseYMD(trip?.start_date);
      const maxDay = Math.max(1, parseInt(totalDayCount, 10) || 1);
      if (!base) return 1;

      const today = parseYMD(todayKey.value || toYMD(new Date())) || new Date();
      today.setHours(12, 0, 0, 0);
      const diffDay = Math.floor((today.getTime() - base.getTime()) / 86400000) + 1;

      // 還沒出發，或旅程已結束，一律回到 Day 1。
      if (diffDay < 1 || diffDay > maxDay) return 1;
      return diffDay;
    };

    // 每個旅程各自記住上次看到的天數。只在使用者手動點天數時更新（見 onDayClick），
    // 程式性設定天數（進旅程時）不寫入，才不會把記憶蓋掉。
    const TRIP_DAYS_KEY = 'travel_trip_days';
    const getRememberedDay = (tripId) => {
      if (!tripId) return 0;
      try {
        const m = JSON.parse(localStorage.getItem(TRIP_DAYS_KEY) || '{}');
        return parseInt(m[String(tripId)], 10) || 0;
      } catch (e) { return 0; }
    };
    const rememberDay = () => {
      if (!currentTrip.value?.id) return;
      try {
        const m = JSON.parse(localStorage.getItem(TRIP_DAYS_KEY) || '{}');
        m[String(currentTrip.value.id)] = currentDay.value || 1;
        localStorage.setItem(TRIP_DAYS_KEY, JSON.stringify(m));
      } catch (e) {}
    };

    // 進旅程時決定停在哪一天：今天在旅程日期範圍內就到今天；否則回到記憶的上次天數，沒有才 Day 1。
    const applyEntryDayByToday = () => {
      const maxDay = Math.max(1, parseInt(totalDays.value, 10) || 1);
      const base = parseYMD(currentTrip.value?.start_date);
      let inRangeToday = 0;
      if (base) {
        const today = parseYMD(todayKey.value || toYMD(new Date())) || new Date();
        today.setHours(12, 0, 0, 0);
        const diffDay = Math.floor((today.getTime() - base.getTime()) / 86400000) + 1;
        if (diffDay >= 1 && diffDay <= maxDay) inRangeToday = diffDay;
      }
      let day;
      if (inRangeToday) {
        day = inRangeToday;
      } else {
        const remembered = getRememberedDay(currentTrip.value?.id);
        day = (remembered >= 1 && remembered <= maxDay) ? remembered : 1;
      }
      currentDay.value = day;
    };

    const dayLabel = (day) => {
      const base = parseYMD(currentTrip.value?.start_date);
      if (!base) return '';
      const dt = addDays(base, day-1);
      const wk = ['日','一','二','三','四','五','六'][dt.getDay()];
      return `${dt.getFullYear()}/${pad2(dt.getMonth()+1)}/${pad2(dt.getDate())} (${wk})`;
    };

    const dayDateYMD = (day) => {
      const base = parseYMD(currentTrip.value?.start_date);
      if (!base) return toYMD(new Date());
      return toYMD(addDays(base, (parseInt(day, 10) || 1) - 1));
    };

    const expenseDateLabel = (expense) => recordCreatedDateLabel(expense);

    const daysFromToday = (ymd) => {
      const target = parseYMD(ymd);
      const today = parseYMD(todayKey.value || toYMD(new Date())) || new Date();
      if (!target) return null;
      today.setHours(12, 0, 0, 0);
      target.setHours(12, 0, 0, 0);
      return Math.round((target.getTime() - today.getTime()) / 86400000);
    };

    const syncPersonSelections = () => {
      const names = people.value.map(person => normalizePersonName(person.name)).filter(Boolean);
      if (!names.includes(newExpense.value.payer)) newExpense.value.payer = names[0] || '';
      newExpense.value.involved = normalizeInvolved(newExpense.value.involved).filter(name => names.includes(normalizePersonName(name)));
      if (!newExpense.value.involved.length) newExpense.value.involved = [...names];
      if (!names.includes(newSharedWalletDeposit.value.person)) newSharedWalletDeposit.value.person = names[0] || '';
      newSharedWalletPayment.value.persons = normalizeSharedWalletPeople(newSharedWalletPayment.value.persons)
        .filter(name => names.includes(name));
    };

    const toggleSharedWalletPaymentPerson = (name) => {
      const person = normalizePersonName(name);
      const validPeople = people.value.map(item => normalizePersonName(item.name)).filter(Boolean);
      if (!person || !validPeople.includes(person)) return;
      const selected = normalizeSharedWalletPeople(newSharedWalletPayment.value.persons)
        .filter(item => validPeople.includes(item));
      newSharedWalletPayment.value.persons = selected.includes(person)
        ? selected.filter(item => item !== person)
        : [...selected, person];
    };

    const selectAllSharedWalletPaymentPeople = () => {
      newSharedWalletPayment.value.persons = [];
    };

    // 編輯錢包交易時的使用者勾選，與新增表單分開，避免兩邊互相污染。
    const toggleEditWalletPerson = (name) => {
      const person = normalizePersonName(name);
      const validPeople = people.value.map(item => normalizePersonName(item.name)).filter(Boolean);
      if (!person || !validPeople.includes(person)) return;
      const selected = normalizeSharedWalletPeople(editWallet.value.persons)
        .filter(item => validPeople.includes(item));
      editWallet.value.persons = selected.includes(person)
        ? selected.filter(item => item !== person)
        : [...selected, person];
    };

    const selectAllEditWalletPeople = () => {
      editWallet.value.persons = [];
    };


    const {
      normalizeOrderValue,
      normalizeAlternativeFlag,
      getAlternativeFlag,
      isAlternativeItem,
      createEmptyTransportDetails,
      normalizeTransportDetails,
      parseItineraryMessage,
      serializeItineraryMessage,
      getItineraryNote,
      getTransportDetails,
      getTransportSummary,
      getItineraryInfoText,
      normalizeItineraryType,
      getItineraryType,
      getItineraryTypeTone,
      getItineraryCategoryLabel,
      getItineraryIcon,
      normalizeItineraryRecord,
      normalizeAlternativeRecord,
      resolveSwipeIntent,
    } = TravelItinerary;

    const {
      normalizeHotelRecord,
      isHotelActiveOnDay,
      hotelDayRangeLabel
    } = TravelHotels;

    const hasHotelOverlap = (startDay, endDay, exceptId = '') =>
      TravelHotels.hasHotelOverlap(hotels.value, startDay, endDay, exceptId);

    const sortDayItemsByStoredOrder = (list) => {
      return list.slice().sort((a, b) => {
        const oa = normalizeOrderValue(a?.order);
        const ob = normalizeOrderValue(b?.order);

        if (oa != null && ob != null && oa !== ob) return oa - ob;
        if (oa != null && ob == null) return -1;
        if (oa == null && ob != null) return 1;

        const ta = timeToNum(a?.time);
        const tb = timeToNum(b?.time);
        if (ta !== tb) return ta - tb;

        return String(a?.name || '').localeCompare(String(b?.name || ''));
      });
    };

    const getDayOrderedItems = (day, isAlternative = false) => {
      const targetDay = parseInt(day, 10) || 1;
      const list = itinerary.value.filter(i =>
        (i.day ? parseInt(i.day,10) : 1) === targetDay &&
        isAlternativeItem(i) === Boolean(isAlternative)
      );
      return sortDayItemsByStoredOrder(list);
    };

    const applyOrderToLocalItinerary = (day, ids, isAlternative = false) => {
      const targetDay = parseInt(day, 10) || 1;
      const altFlag = Boolean(isAlternative) ? 'v' : '';
      const idOrder = Array.isArray(ids) ? ids.map(String) : [];
      const dayItems = itinerary.value.filter(i =>
        (i.day ? parseInt(i.day,10) : 1) === targetDay &&
        isAlternativeItem(i) === Boolean(isAlternative)
      );
      const map = new Map(dayItems.map(item => [String(item.id), item]));

      let order = 1;
      idOrder.forEach((id) => {
        const item = map.get(String(id));
        if (item) {
          item.is_alternative = altFlag;
          item.order = order++;
          map.delete(String(id));
        }
      });

      sortDayItemsByStoredOrder(Array.from(map.values())).forEach((item) => {
        item.is_alternative = altFlag;
        item.order = order++;
      });
    };

    const hasCompleteSequentialOrder = (day, isAlternative = false) => {
      const items = itinerary.value.filter(i =>
        (i.day ? parseInt(i.day,10) : 1) === (parseInt(day, 10) || 1) &&
        isAlternativeItem(i) === Boolean(isAlternative)
      );
      if (!items.length) return true;

      const orders = items.map(item => normalizeOrderValue(item.order));
      if (orders.some(v => v == null)) return false;

      const sorted = orders.slice().sort((a, b) => a - b);
      if (new Set(sorted).size !== sorted.length) return false;

      return sorted.every((value, index) => value === index + 1);
    };

    const ensureAllDayOrdersSynced = async (tripId) => {
      if (!tripId) return;
      const maxDay = itinerary.value.reduce((m, it) => Math.max(m, it.day ? parseInt(it.day,10) : 1), 1);

      for (let day = 1; day <= maxDay; day++) {
        for (const isAlt of [false, true]) {
          const items = getDayOrderedItems(day, isAlt);
          if (!items.length) continue;
          if (hasCompleteSequentialOrder(day, isAlt)) continue;

          const ids = items.map(item => String(item.id));
          applyOrderToLocalItinerary(day, ids, isAlt);
          try {
            await saveOrderToDB(tripId, day, ids, isAlt);
          } catch (e) {}
        }
      }
    };



    const { jsonp, apiGet } = TravelApi;
    const cacheKey = TravelCache.tripCacheKey;

    const saveTripCache = (tripId) => {
      if (!tripId || String(currentTrip.value?.id || '') !== String(tripId)) return;
      try {
        localStorage.setItem(cacheKey(tripId), JSON.stringify({
          itinerary: itinerary.value,
          expenses: expenses.value,
          sharedWalletTransactions: sharedWalletTransactions.value,
          personalLedgerEntries: personalLedgerManualEntries.value,
          people: people.value,
          hotels: hotels.value,
          flights: TravelFlights.normalizeFlights(flights.value, tripId),
          flightsMeta: flightMeta.value,
          alternatives: alternatives.value,
          trip: currentTrip.value,
          ts: Date.now()
        }));
      } catch(e){}
    };

    const loadTripCache = (tripId) => {
      try {
        const raw = localStorage.getItem(cacheKey(tripId));
        if (!raw) return false;

        const c = JSON.parse(raw);
        // A stale refresh may have saved another trip under this cache key.
        if (c.trip && String(c.trip.id || '') !== String(tripId)) return false;

        itinerary.value = Array.isArray(c.itinerary) ? c.itinerary.map(normalizeItineraryRecord) : [];
        expenses.value  = Array.isArray(c.expenses) ? c.expenses.map(normalizeExpenseRecord) : [];
        sharedWalletTransactions.value = Array.isArray(c.sharedWalletTransactions)
          ? c.sharedWalletTransactions.map(normalizeSharedWalletTransaction)
          : [];
        personalLedgerManualEntries.value = Array.isArray(c.personalLedgerEntries)
          ? c.personalLedgerEntries.map(normalizeManualEntry)
          : [];
        people.value = filterActualPeople(c.people);
        if (!people.value.length) people.value = [{id:'default', name:'我'}];
        syncPersonSelections();
        syncLedgerOwnerSelection();
        hotels.value    = Array.isArray(c.hotels) ? c.hotels.map(normalizeHotelRecord) : [];
        flights.value = TravelFlights.normalizeFlights(c.flights, tripId);
        flightMeta.value = c.flightsMeta || null;
        alternatives.value = Array.isArray(c.alternatives) ? c.alternatives.map(normalizeAlternativeRecord) : [];

        if (c.trip) currentTrip.value = { ...currentTrip.value, ...c.trip };

        manualTotalDays.value = 1;

        return true;
      } catch(e){
        return false;
      }
    };

    const { rawPostJSON } = TravelApi;
    const pendingQueueKey = TravelCache.pendingQueueKey;

    const recordSyncDebug = (event, job, extra = {}) => TravelSyncDebug.record({
      event,
      tripId: currentTrip.value?.id || '',
      tripName: currentTrip.value?.name || '',
      job,
      ...extra
    });

    const savePendingQueue = () => {
      if (!currentTrip.value?.id) return;
      try {
        localStorage.setItem(pendingQueueKey(currentTrip.value.id), JSON.stringify(pendingSyncQueue.value));
      } catch (e) {}
    };

    const reconcilePendingQueueWithCloud = (cloudData) => {
      if (!pendingSyncQueue.value.length) return false;
      const result = TravelSyncQueue.reconcilePendingJobs(pendingSyncQueue.value, cloudData);
      if (!result.confirmed.length) return false;

      pendingSyncQueue.value = result.pending;
      savePendingQueue();
      result.confirmed.forEach(job => {
        recordSyncDebug('cloud_confirmed', job, { previousError: job.error || '' });
      });
      syncStatus.value = pendingSyncQueue.value.length ? 'queued' : 'synced';
      syncMessage.value = pendingSyncQueue.value.length
        ? `${pendingSyncQueue.value.length} 筆待重送`
        : '已同步';
      return true;
    };

    const normalizePendingJob = (job) => {
      if (!job || typeof job !== 'object') {
        return {
          id: generateId(),
          payload: {},
          attempts: SYNC_MAX_AUTO_RETRIES,
          error: '同步佇列資料格式無效',
          created_at: new Date().toISOString()
        };
      }
      const payload = job.payload && typeof job.payload === 'object' ? job.payload : null;
      const attempts = Number(job.attempts);
      return {
        ...job,
        id: String(job.id || generateId()),
        payload: payload || {},
        attempts: Number.isFinite(attempts) && attempts >= 0 ? attempts : 0,
        error: String(job.error || (payload?.action ? '' : '同步佇列資料格式無效')),
        created_at: job.created_at || new Date().toISOString()
      };
    };

    const pendingQueueFailureMessage = (jobs) => {
      const count = Array.isArray(jobs) ? jobs.length : 0;
      return `有 ${count} 筆資料同步失敗，請按同步重試`;
    };

    const loadPendingQueue = (tripId) => {
      try {
        const raw = localStorage.getItem(pendingQueueKey(tripId));
        const parsed = raw ? JSON.parse(raw) : [];
        pendingSyncQueue.value = Array.isArray(parsed)
          ? parsed.map(normalizePendingJob)
          : [];
        syncStatus.value = pendingSyncQueue.value.length ? 'queued' : 'synced';
      } catch (e) {
        pendingSyncQueue.value = [];
        syncStatus.value = 'synced';
      }
    };

    const enqueuePendingWrite = (payload, err, originTripId = String(currentTrip.value?.id || ''), jobOptions = {}) => {
      const tripId = String(originTripId || '');
      if (!tripId || !payload?.action) return;
      const job = {
        rollback: jobOptions.rollback || null,
        retryDefinitive: jobOptions.retryDefinitive === true,
        id: generateId(),
        payload,
        attempts: 0,
        error: String(err?.message || err || ''),
        created_at: new Date().toISOString()
      };
      const isActiveTrip = String(currentTrip.value?.id || '') === tripId;
      if (isActiveTrip) {
        pendingSyncQueue.value.push(job);
        syncStatus.value = 'queued';
        syncMessage.value = '已暫存，稍後重送';
        savePendingQueue();
      } else {
        try {
          const key = pendingQueueKey(tripId);
          const existing = JSON.parse(localStorage.getItem(key) || '[]');
          const jobs = Array.isArray(existing) ? existing.map(normalizePendingJob) : [];
          localStorage.setItem(key, JSON.stringify([...jobs, job]));
        } catch (_) {}
      }
      recordSyncDebug('queued', job, { error: job.error, tripId });
    };

    const supersedePendingWrites = (originTripId, successfulPayload) => {
      if (String(successfulPayload?.type || '') !== 'personal_ledger') return;
      const tripId = String(originTripId || '');
      if (!tripId) return;
      const activeTrip = String(currentTrip.value?.id || '') === tripId;
      try {
        const key = pendingQueueKey(tripId);
        const source = activeTrip
          ? pendingSyncQueue.value
          : JSON.parse(localStorage.getItem(key) || '[]');
        const normalized = Array.isArray(source) ? source.map(normalizePendingJob) : [];
        const remaining = TravelSyncQueue.discardSupersededJobs(normalized, successfulPayload);
        if (remaining.length === normalized.length) return;
        localStorage.setItem(key, JSON.stringify(remaining));
        if (activeTrip) pendingSyncQueue.value = remaining;
      } catch (_) {}
    };

    const isPendingWriteForTrip = (originTripId, jobId) => {
      const tripId = String(originTripId || '');
      if (!tripId || !jobId) return false;
      if (String(currentTrip.value?.id || '') === tripId) {
        return TravelSyncQueue.hasPendingJob(pendingSyncQueue.value, jobId);
      }
      try {
        const parsed = JSON.parse(localStorage.getItem(pendingQueueKey(tripId)) || '[]');
        return TravelSyncQueue.hasPendingJob(parsed, jobId);
      } catch (_) {
        return true;
      }
    };

    const enqueueMutationWrite = (write) => {
      mutationRevision++;
      pendingMutationWrites += 1;
      const request = mutationWriteChain.then(write, write);
      mutationWriteChain = request.catch(() => undefined);
      return request.finally(() => {
        pendingMutationWrites -= 1;
      });
    };

    const assertMutationResponse = TravelSyncQueue.assertMutationResponse;

    const flushPendingQueue = (options = {}) => {
      if (pendingQueueFlushPromise) return pendingQueueFlushPromise;
      if (!currentTrip.value?.id) return Promise.resolve(false);
      if (!pendingSyncQueue.value.length) {
        if (pendingMutationWrites === 0) {
          syncStatus.value = 'synced';
          syncMessage.value = '';
        }
        return Promise.resolve(true);
      }

      const tripId = String(currentTrip.value.id);
      const force = options.force === true;
      const queueSnapshot = pendingSyncQueue.value.filter((job) => (
        force || Number(job?.attempts || 0) < SYNC_MAX_AUTO_RETRIES
      ));
      if (!queueSnapshot.length) {
        syncStatus.value = 'error';
        syncMessage.value = pendingQueueFailureMessage(pendingSyncQueue.value);
        return Promise.resolve(false);
      }

      const run = (async () => {
        isFlushingQueue.value = true;
        syncStatus.value = 'syncing';

        const outcomes = [];
        const rejectedIds = [];
        for (const job of queueSnapshot) {
          try {
            if (!job?.payload?.action) throw new Error('同步佇列資料格式無效');
            const res = await enqueueMutationWrite(() => {
              if (!isPendingWriteForTrip(tripId, job.id)) {
                return { status: 'superseded', superseded: true };
              }
              return rawPostJSON(job.payload);
            });
            if (res?.superseded) {
              outcomes.push({ id: job.id, status: 'superseded' });
              recordSyncDebug('retry_superseded', job);
              continue;
            }
            assertMutationResponse(res);
            outcomes.push({ id: job.id, status: 'success' });
            recordSyncDebug('retry_succeeded', job, { response: res });
          } catch (err) {
            if (err?.code === 'API_REJECTED' && job.retryDefinitive !== true) {
              outcomes.push({ id: job.id, status: 'rejected' });
              rejectedIds.push(job.id);
              recordSyncDebug('retry_rejected', job, { error: String(err?.message || err || '') });
              continue;
            }
            const failedJob = {
              ...normalizePendingJob(job),
              attempts: (job.attempts || 0) + 1,
              error: String(err?.message || err || ''),
              last_try_at: new Date().toISOString()
            };
            outcomes.push({ id: job.id, status: 'retry', job: failedJob });
            recordSyncDebug('retry_failed', failedJob, { error: failedJob.error });
          }
        }

        const activeTrip = String(currentTrip.value?.id || '') === tripId;
        let originJobs = [];
        try {
          const stored = localStorage.getItem(pendingQueueKey(tripId));
          const parsed = stored ? JSON.parse(stored) : [];
          originJobs = activeTrip
            ? pendingSyncQueue.value.map(normalizePendingJob)
            : (Array.isArray(parsed) ? parsed.map(normalizePendingJob) : []);
        } catch (_) {
          originJobs = activeTrip ? pendingSyncQueue.value.map(normalizePendingJob) : queueSnapshot.slice();
        }

        const rebased = rebasePersonalLedgerJobs(tripId, originJobs, rejectedIds);
        const settledQueue = TravelSyncQueue.settlePendingJobs(originJobs, outcomes).map(job => ({
          ...job,
          rollback: rebased.rollbacks[String(job?.id || '')] || job.rollback || null
        }));
        try {
          localStorage.setItem(pendingQueueKey(tripId), JSON.stringify(settledQueue));
        } catch (_) {}

        if (activeTrip) {
          pendingSyncQueue.value = settledQueue;
          const blockedJobs = settledQueue.filter((job) => (
            Number(job?.attempts || 0) >= SYNC_MAX_AUTO_RETRIES
          ));
          if (blockedJobs.length) {
            syncStatus.value = 'error';
            syncMessage.value = pendingQueueFailureMessage(blockedJobs);
          } else {
            syncStatus.value = pendingSyncQueue.value.length ? 'queued' : 'synced';
            syncMessage.value = pendingSyncQueue.value.length
              ? `${pendingSyncQueue.value.length} 筆待重送`
              : '已同步';
          }
        }
        return settledQueue.length === 0;
      })().catch((err) => {
        console.error('flushPendingQueue failed:', err);
        syncStatus.value = 'error';
        syncMessage.value = String(err?.message || err || '同步失敗');
        return false;
      }).finally(() => {
        isFlushingQueue.value = false;
      });

      pendingQueueFlushPromise = run.finally(() => {
        pendingQueueFlushPromise = null;
      });
      return pendingQueueFlushPromise;
    };

    const postJSON = async (payload, options = {}) => {
      const queueOnFail = options.queueOnFail !== false;
      const originTripId = String(currentTrip.value?.id || '');
      const isOriginTripActive = () => String(currentTrip.value?.id || '') === originTripId;
      if (payload?.action) syncStatus.value = 'syncing';

      try {
        const res = await enqueueMutationWrite(async () => {
          const response = await rawPostJSON(payload);
          assertMutationResponse(response);
          supersedePendingWrites(originTripId, payload);
          return response;
        });
        if (payload?.action && isOriginTripActive() && pendingSyncQueue.value.length === 0 && pendingMutationWrites === 0) {
          syncStatus.value = 'synced';
          syncMessage.value = '已同步';
        }
        return res;
      } catch (err) {
        if (queueOnFail && payload?.action && err?.code !== 'API_REJECTED') {
          enqueuePendingWrite(payload, err, originTripId, { rollback: options.rollback || null });
          return { status: 'queued', queued: true, message: String(err?.message || err || '') };
        }
        if (isOriginTripActive()) {
          syncStatus.value = 'error';
          syncMessage.value = String(err?.message || err || '同步失敗');
        }
        throw err;
      }
    };

    const resolveFlightCountry = TravelFlights.createCountryResolver({
      read: key => TravelCache.readJSON(key),
      write: (key, value) => TravelCache.writeJSON(key, value),
      geocode: async city => {
        if (navigator.onLine === false) return '';
        await loadGoogleMaps();
        if (!window.google?.maps?.Geocoder) return '';
        return new Promise(resolve => {
          new window.google.maps.Geocoder().geocode({ address: city }, (results, status) => {
            const codes = status === 'OK' && Array.isArray(results)
              ? [...new Set(results.map(result => result.address_components?.find(part => part.types?.includes('country'))?.short_name).filter(Boolean))]
              : [];
            resolve(codes.length === 1 ? codes[0] : '');
          });
        });
      }
    });
    const updateFlightCountry = async () => {
      const generation = ++flightCountryGeneration;
      const tripId = String(currentTrip.value?.id || '');
      const city = String(currentTrip.value?.city || '');
      flightCountry.value = TravelFlights.countryFromCity(city);
      if (currentTab.value === 'flights' && !flightCountry.value.eligible) currentTab.value = 'itinerary';
      const result = await resolveFlightCountry(city);
      if (generation !== flightCountryGeneration || String(currentTrip.value?.id || '') !== tripId || String(currentTrip.value?.city || '') !== city) return;
      flightCountry.value = result;
      if (city && !result.countryCode) console.debug('Flight destination unresolved', { city, reason: result.reason });
      if (currentTab.value === 'flights' && !result.eligible) currentTab.value = 'itinerary';
    };
    const flightCards = computed(() => flights.value.map(flight => TravelFlights.presentFlight(flight, currentTrip.value, totalDays.value)));
    const flightSlots = computed(() => TravelFlights.timelineSlots(showFlightsTab.value ? flightCards.value : [], [], currentDay.value));
    const closeFlightModal = () => {
      if (!isSavingFlight.value) showFlightModal.value = false;
    };
    const openFlightModal = (id = '') => {
      if (!showFlightsTab.value || !flightBackendReady.value || isSavingFlight.value) return;
      const item = id ? flights.value.find(flight => flight.id === String(id)) : null;
      if (id && !item) return;
      flightEditingId = item?.id || '';
      flightEditorTripId = String(currentTrip.value.id);
      flightForm.value = TravelFlights.flightToForm(item || {});
      if (!item) {
        const start = TravelFlights.validDate(String(currentTrip.value.start_date || '').slice(0, 10));
        if (start) {
          const day = new Date(Date.parse(start + 'T00:00:00Z') + (currentDay.value - 1) * 86400000).toISOString().slice(0, 10);
          flightForm.value.depart_date = day;
          flightForm.value.arrive_date = day;
        }
      }
      flightError.value = '';
      showFlightModal.value = true;
    };
    // Only server-confirmed flight mutations change the UI/cache; failed writes are never shown as synced.
    const writeFlightMutation = async (payload, apply) => {
      if (isSavingFlight.value) return false;
      if (!flightBackendReady.value) throw Error('請先更新航班後端與工作表欄位');
      if (navigator.onLine === false) throw Error('目前離線，請連線後再儲存航班');
      const tripId = String(currentTrip.value?.id || '');
      if (!tripId) return false;
      isSavingFlight.value = true;
      flightPageError.value = '';
      try {
        const response = await postJSON(payload, { queueOnFail: false });
        flightFailuresByTrip.delete(tripId);
        if (String(currentTrip.value?.id || '') === tripId) {
          flightPageError.value = '';
          flightDataRevision++;
          flights.value = TravelFlights.normalizeFlights(apply(flights.value, response), tripId);
          saveTripCache(tripId);
        } else {
          const cached = TravelCache.readJSON(cacheKey(tripId));
          if (cached) TravelCache.writeJSON(cacheKey(tripId), { ...cached, flights: TravelFlights.normalizeFlights(apply(cached.flights || [], response), tripId) });
        }
        return true;
      } finally {
        isSavingFlight.value = false;
      }
    };
    const recordFlightFailure = (tripId, err) => {
      const message = String(err?.message || '航班儲存失敗');
      flightFailuresByTrip.set(tripId, message);
      if (String(currentTrip.value?.id || '') === tripId) flightPageError.value = message;
      return message;
    };
    const saveFlight = async () => {
      if (isSavingFlight.value || !showFlightModal.value) return;
      const originTripId = flightEditorTripId;
      flightError.value = '';
      try {
        if (String(currentTrip.value?.id || '') !== flightEditorTripId) throw Error('旅程已切換，請重新開啟航班表單');
        const data = TravelFlights.flightFromForm(flightForm.value, flightEditorTripId);
        if (!data.id) {
          data.id = window.crypto?.randomUUID?.() || 'flight-' + Date.now() + '-' + Math.random().toString(36).slice(2);
          data.flight_id = data.id;
          flightForm.value.id = data.id;
          flightForm.value.flight_id = data.id;
        }
        let confirmed;
        const adding = !flightEditingId;
        const ok = await writeFlightMutation({ action: adding ? 'add' : 'edit', type: 'flights', data }, (items, response) => {
          const saved = TravelFlights.normalizeFlight(response.flight || data);
          confirmed = saved;
          return items.filter(item => String(item.flight_id || item.id) !== data.id).concat(saved);
        });
        if (ok && adding && confirmed && JSON.stringify(confirmed) !== JSON.stringify(data)
          && String(currentTrip.value?.id || '') === originTripId && showFlightModal.value) {
          flightEditingId = confirmed.id;
          flightError.value = '航班已存在，本次修改已保留在表單；請再次儲存以更新這筆航班。';
          return;
        }
        if (ok) showFlightModal.value = false;
      } catch (err) {
        const message = recordFlightFailure(originTripId, err);
        if (String(currentTrip.value?.id || '') === originTripId) flightError.value = message;
      }
    };
    const removeFlight = async id => {
      if (isSavingFlight.value) return;
      const item = flights.value.find(flight => flight.id === String(id));
      if (!item || !confirm('確定刪除此航班？每日行程中的航班也會一併移除。')) return;
      const originTripId = String(currentTrip.value.id);
      try {
        await writeFlightMutation({ action: 'del', type: 'flights', id: item.id, tripId: String(currentTrip.value.id) }, items => items.filter(flight => String(flight.flight_id || flight.id) !== item.id));
      } catch (err) { recordFlightFailure(originTripId, err); }
    };
    const setFlightVisibility = async visible => {
      if (isSavingFlight.value) return;
      const originTripId = String(currentTrip.value?.id || '');
      try {
        await writeFlightMutation({ action: 'set_flight_visibility', type: 'flights', tripId: String(currentTrip.value.id), show_in_itinerary: Boolean(visible) }, (items, response) => response.flights || items.map(flight => ({ ...flight, show_in_itinerary: Boolean(visible) })));
      } catch (err) { recordFlightFailure(originTripId, err); }
    };
    const focusFlight = async id => {
      if (!showFlightsTab.value) return;
      focusedFlightId.value = String(id);
      await switchTab('flights');
      await nextTick();
      const card = document.getElementById('flight-' + id);
      card?.scrollIntoView({ block: 'center', behavior: 'auto' });
      card?.focus({ preventScroll: true });
    };
    const openFlightAirport = id => {
      const flight = flights.value.find(item => item.id === String(id));
      if (!flight?.depart_airport) return;
      const airport = TravelFlights.resolveAirport(flight.depart_airport);
      const place = TravelFlights.airportMapPlace(flight.depart_airport);
      if (isKoreaTrip.value && airport?.timeZone === 'Asia/Seoul') {
        openNaverMap({ name: place.name, nameKo: place.name_ko, address: place.name_ko || place.name, lat: null, lng: null });
        return;
      }
      openMapWindow('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place.name));
    };

    const saveTripsCache = () => {
      try {
        localStorage.setItem('trips_cache', JSON.stringify({
          ts: Date.now(),
          data: trips.value
        }));
      } catch(e) {}
    };

    const loadTripsCache = () => {
      try {
        const raw = localStorage.getItem('trips_cache');
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        trips.value = Array.isArray(parsed?.data) ? parsed.data : [];
        return trips.value.length > 0;
      } catch(e) {
        return false;
      }
    };

    let tripCacheSaveTimer = null;
    const scheduleTripCacheSave = () => {
      if (!currentTrip.value?.id) return;
      clearTimeout(tripCacheSaveTimer);
      tripCacheSaveTimer = setTimeout(() => {
        saveTripCache(currentTrip.value.id);
      }, 250);
    };

    let tripsCacheSaveTimer = null;
    const scheduleTripsCacheSave = () => {
      clearTimeout(tripsCacheSaveTimer);
      tripsCacheSaveTimer = setTimeout(() => {
        saveTripsCache();
      }, 250);
    };

    const setOrderIds = (tripId, day, ids, isAlternative = false) => {
      applyOrderToLocalItinerary(day, ids, isAlternative);
      scheduleTripCacheSave();
    };
    const getOrderIds = (tripId, day, isAlternative = false) => getDayOrderedItems(day, isAlternative).map(item => String(item.id));
    const clearOrderIds = (tripId, day, isAlternative = false) => {
      const targetDay = parseInt(day, 10) || 1;
      itinerary.value.forEach((item) => {
        if ((item.day ? parseInt(item.day,10) : 1) === targetDay && isAlternativeItem(item) === Boolean(isAlternative)) {
          item.order = null;
        }
      });
      scheduleTripCacheSave();
    };

    const saveOrderToDB = async (tripId, day, ids, isAlternative = false) => {
      const response = await postJSON({
        action: 'save_order',
        tripId,
        day: String(day),
        order: (ids||[]).join(','),
        isAlternative: isAlternative ? 'v' : ''
      });
      if (response && response.status === 'error') {
        throw new Error(response.message || 'save order failed');
      }
      return response;
    };

    const handleItineraryContentClick = (event, place) => {
      if (event?.target?.closest && event.target.closest('a')) return;
      openExternalMap(place);
    };

    const markMapReady = () => {
      if (typeof window.google?.maps?.Map !== 'function') return false;
      isMapReady.value = true;
      mapLoadStatus.value = 'ready';
      return true;
    };

    const loadGoogleMaps = () => {
      if (markMapReady()) return Promise.resolve(true);
      if (mapLoadPromise) return mapLoadPromise;
      if (mapLoadStatus.value === 'error') return Promise.resolve(false);

      mapLoadStatus.value = 'loading';
      const script = document.createElement('script');
      script.src = `https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}&libraries=places&language=zh-TW`;
      script.async = true;
      script.setAttribute('data-google-maps-loader', '1');
      let finish;
      mapLoadPromise = new Promise(resolve => {
        const timer = setTimeout(() => finish(false), 10000);
        finish = ready => {
          if (!mapLoadPromise) return;
          clearTimeout(timer);
          script.onload = script.onerror = null;
          mapLoadPromise = null;
          if (!ready) {
            script.parentNode?.removeChild(script);
            isMapReady.value = false;
            mapLoadStatus.value = 'error';
          }
          resolve(ready);
        };
      });
      const pending = mapLoadPromise;
      script.onload = () => finish(markMapReady());
      script.onerror = () => finish(false);
      try { document.head.appendChild(script); }
      catch (_) { finish(false); }
      return pending;
    };

    // 共用同一個 AutocompleteService，避免每處搜尋各自建立實例。
    const ensureAutocompleteService = async () => {
      if (!window.google || !window.google.maps) await loadGoogleMaps();
      if (!window.google?.maps?.places?.AutocompleteService) return null;
      if (!autocompleteService) autocompleteService = new google.maps.places.AutocompleteService();
      return autocompleteService;
    };

    const getPlaceDetails = (placeId, language = 'zh-TW') => {
      return new Promise(async (resolve) => {
        // Naver 的 place_id 不是 Google 的識別碼，送出去只會換到 INVALID_REQUEST。
        // 這裡直接擋掉，呼叫端既有的 null fallback 就會接手。
        if (/^naver_/.test(String(placeId || ''))) {
          resolve(null);
          return;
        }

        if (!window.google || !window.google.maps) {
          await loadGoogleMaps();
        }

        if (!window.google || !window.google.maps || !google.maps.places?.PlacesService) {
          resolve(null);
          return;
        }

        const dummyMap = new google.maps.Map(document.createElement('div'));
        const service = new google.maps.places.PlacesService(dummyMap);

        service.getDetails(
          {
            placeId,
            fields: TravelPlaces.getPlaceDetailFields(),
            language
          },
          (place, status) => {
            if (status === google.maps.places.PlacesServiceStatus.OK && place) {
              resolve(place);
            } else {
              resolve(null);
            }
          }
        );
      });
    };

    const openMapWindow = (url) => {
      if (!url) return false;

      const appUrl = TravelMaps.buildGoogleAppUrl(url, {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints
      });
      if (appUrl) {
        window.location.href = appUrl;
        return true;
      }

      const popup = window.open(url, '_blank');
      if (popup) {
        try { popup.opener = null; } catch (err) {}
        return true;
      }

      window.location.href = url;
      return false;
    };

    // appname 是 Naver URL scheme 的必填參數，網頁要填頁面網址；
    // Naver Map 用它做「返回原 App」，填非網址的字串會讓那條路徑失效。
    const naverAppName = () => String(window.location?.host || 'travel');

    const openNaverMap = ({ name = '', nameKo = '', address = '', lat = null, lng = null }) => {
      const params = { name, nameKo, address, lat, lng };
      if (isDesktopLayout()) {
        openMapWindow(TravelMaps.buildNaverWebPlaceUrl(params));
        return;
      }

      const url = TravelMaps.buildNaverPlaceUrl({
        ...params,
        appname: naverAppName()
      });
      if (url) window.location.href = url;
    };

    const { resolveWeatherLocation, loadTripWeather, loadTripForecast, scheduleTripWeatherLoad } = TravelWeather.create({
      tripWeather,
      tripForecast,
      currentTrip,
      currentDay,
      totalDays,
      dayDateYMD,
      daysFromToday,
      // 這幾個宣告在本行之後，包一層才不會踩到 TDZ。
      getDayOrderedItems: (d, alt) => getDayOrderedItems(d, alt),
      getHotelsForDay: (d) => getHotelsForDay(d),
      loadGoogleMaps: () => loadGoogleMaps(),
      dateUtils: { toYMD, parseYMD, addDays }
    });

    const initGoogleMap = () => {
      if (!window.google || !window.google.maps) return;

      const mapEl = document.getElementById('map');
      if (!mapEl) return;

      const needRecreate = !mapInstance || mapElementRef !== mapEl;

      if (needRecreate) {
        mapElementRef = mapEl;

        mapInstance = new google.maps.Map(mapEl, {
          center: { lat: 23.6, lng: 121 },
          zoom: 8,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false
        });

        infoWindow = new google.maps.InfoWindow();

        // 地圖換了新實例，舊 marker 還掛在被丟棄的那張地圖上。
        // 不清掉指紋的話 updateMapMarkers() 會判定「內容沒變」而跳過重建，新地圖會是空的。
        markers.forEach(m => m.setMap(null));
        markers = [];
        mapMarkerByPointKey.clear();
        lastMarkerSignature = '';
      }

      updateMapMarkers();
    };

    const hasMapCoordinates = (item) => {
      // Number(null) 與 Number('') 都是 0，而 Number.isFinite(0) 是 true。
      // 直接轉型會讓「還沒拿到座標」的項目通過守門，marker 落在 (0,0) 的幾內亞灣：
      // 新增當下先閃到非洲外海，等背景 geocode 完成才收斂回來。空值必須先擋掉。
      const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
      if (isBlank(item?.lat) || isBlank(item?.lng)) return false;

      const lat = Number(item.lat);
      const lng = Number(item.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

      // 已經寫進 Sheets 的髒資料：正好 (0,0) 幾乎必然是漏掉的空值，不是真實地點。
      // 單一軸為 0 仍然合法（本初子午線、赤道）。
      return !(lat === 0 && lng === 0);
    };

    const shouldShowItineraryOnMap = (item) => {
      return hasMapCoordinates(item);
    };

    const getMapPointKey = (kind, item) => `${kind}:${String(item?.id || '')}`;

    const getMapHotels = (day) => showMapHotels.value
      ? hotels.value.filter(hotel => (!day || isHotelActiveOnDay(hotel, day)) && hasMapCoordinates(hotel))
      : [];

    const getMapAlternatives = (day) => showMapAlternatives.value
      ? sortDayItemsByStoredOrder(itinerary.value.filter(item =>
        isAlternativeItem(item) && shouldShowItineraryOnMap(item)
        && (!day || (parseInt(item.day, 10) || 1) === day)))
      : [];

    const getMapAirportCandidates = (day) => {
      if (!showMapAirports.value || !showFlightsTab.value) return [];
      const seen = new Set();
      return flightCards.value.filter(flight => {
        if (!flight.isValid || !flight.show_in_itinerary || !flight.day || (day && flight.day !== day)) return false;
        if (String(flight.trip_id) !== String(currentTrip.value?.id)) return false;
        const key = TravelFlights.resolveAirport(flight.departAirport)?.code || String(flight.departAirport).trim().toUpperCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(flight => ({
        flight,
        airportKey: TravelFlights.resolveAirport(flight.departAirport)?.code || String(flight.departAirport).trim().toUpperCase(),
        name: TravelFlights.airportMapPlace(flight.departAirport).name
      }));
    };

    const getMapAirports = (day) => getMapAirportCandidates(day).flatMap(({ flight, airportKey, name }) => {
      const position = airportMapLocations.value[airportKey];
      if (!hasMapCoordinates(position)) return [];
      return [{
        key: getMapPointKey('airport', { id: airportKey }), kind: 'airport', id: airportKey,
        name, address: '', day: flight.day, timeLabel: flight.departTimeLabel,
        category: '交通', tone: 'transport', flightId: flight.id,
        lat: position.lat, lng: position.lng, source: flight
      }];
    });

    const resolveMapAirports = (day) => {
      if (!window.google?.maps?.Geocoder) return;
      for (const { airportKey, name } of getMapAirportCandidates(day)) {
        if (airportMapLocations.value[airportKey] || pendingAirportMapLookups.has(airportKey)) continue;
        const request = new Promise(resolve => {
          const timer = setTimeout(() => resolve(null), 12000);
          try {
            new google.maps.Geocoder().geocode({ address: name }, (results, status) => {
              clearTimeout(timer);
              const location = status === 'OK' && results?.[0]?.geometry?.location;
              const position = location ? { lat: location.lat(), lng: location.lng() } : null;
              resolve(hasMapCoordinates(position) && Math.abs(position.lat) <= 90 && Math.abs(position.lng) <= 180 ? position : null);
            });
          } catch (err) { clearTimeout(timer); resolve(null); }
        });
        pendingAirportMapLookups.set(airportKey, request);
        request.then(position => {
          pendingAirportMapLookups.delete(airportKey);
          if (!position) return;
          airportMapLocations.value = { ...airportMapLocations.value, [airportKey]: position };
          // Recheck today's candidates: another trip may be waiting for the same lookup.
          if (getMapAirportCandidates(getMapDisplayDay()).some(airport => airport.airportKey === airportKey)) updateMapMarkers();
        });
      }
    };

    const clearMapExtraSelection = (kind) => {
      if (selectedMapPoint.value?.kind === kind) markMapPointSelected(null);
      infoWindow?.close();
    };

    const toggleMapHotels = () => {
      showMapHotels.value = !showMapHotels.value;
      TravelCache.writeJSON(MAP_HOTELS_KEY, showMapHotels.value);
      clearMapExtraSelection('hotel');
      updateMapMarkers();
    };

    const toggleMapAirports = () => {
      showMapAirports.value = !showMapAirports.value;
      TravelCache.writeJSON(MAP_AIRPORTS_KEY, showMapAirports.value);
      clearMapExtraSelection('airport');
      updateMapMarkers();
    };

    const toggleMapAlternatives = () => {
      showMapAlternatives.value = !showMapAlternatives.value;
      TravelCache.writeJSON(MAP_ALTERNATIVES_KEY, showMapAlternatives.value);
      clearMapExtraSelection('alternative');
      updateMapMarkers();
    };

    const makeItineraryMapPoint = (item, kind = 'itinerary') => ({
      key: getMapPointKey(kind, item), kind, id: item.id,
      name: item.name || '未命名行程', address: item.address || '',
      timeLabel: item.time ? formatTime(item.time) : '',
      category: getItineraryCategoryLabel(item), tone: getItineraryTypeTone(item),
      icon: kind === 'alternative' ? 'book-open' : getItineraryIcon(item),
      lat: Number(item.lat), lng: Number(item.lng), source: item
    });

    const getCurrentDayMapPoints = () => {
      const day = parseInt(currentDay.value, 10) || 1;
      const dayItems = sortDayItemsByStoredOrder(
        itinerary.value.filter(item =>
          !isAlternativeItem(item)
          && (item.day ? parseInt(item.day, 10) || 1 : 1) === day
          && shouldShowItineraryOnMap(item)
        )
      ).map(item => makeItineraryMapPoint(item));
      const dayAlternatives = getMapAlternatives(day).map(item => makeItineraryMapPoint(item, 'alternative'));

      const dayHotels = getMapHotels(day)
        .slice()
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        .map(hotel => ({
          key: getMapPointKey('hotel', hotel),
          kind: 'hotel',
          id: hotel.id,
          name: hotel.name || '住宿',
          address: hotel.address || '',
          timeLabel: '住宿',
          category: '住宿',
          tone: 'hotel',
          icon: 'bed',
          lat: Number(hotel.lat),
          lng: Number(hotel.lng),
          source: hotel
        }));

      return dayItems.concat(dayAlternatives, dayHotels, getMapAirports(day));
    };

    const currentDayMapPoints = computed(getCurrentDayMapPoints);

    const closeMapLocator = () => {
      mapLocatorOpen.value = false;
    };

    const toggleMapLocator = () => {
      const willOpen = !mapLocatorOpen.value;
      if (willOpen) closeProbeSearchPanel();
      mapLocatorOpen.value = willOpen;
    };

    const applyMapMarkerSelection = () => {
      const selectedKey = selectedMapPoint.value?.key || '';
      mapMarkerByPointKey.forEach((entry, key) => {
        const active = key === selectedKey;
        const color = active ? '#2563eb' : entry.baseColor;
        entry.marker.setIcon(entry.kind === 'hotel' ? makeHotelMapPinIcon(color) : entry.kind === 'airport' ? makeAirportMapPinIcon(color) : entry.kind === 'alternative' ? makeAlternativeMapPinIcon(color) : makeMapPinIcon(color));
        entry.marker.setZIndex(active ? 1200 : entry.zIndex);
      });
    };

    const markMapPointSelected = (point) => {
      selectedMapPoint.value = point ? { ...point } : null;
      applyMapMarkerSelection();
    };

    const focusItineraryMapPoint = (point) => {
      if (!point || !mapInstance || !hasMapCoordinates(point)) return;

      const entry = mapMarkerByPointKey.get(point.key);
      markMapPointSelected(point);
      closeMapLocator();

      mapInstance.panTo({ lat: Number(point.lat), lng: Number(point.lng) });
      if ((mapInstance.getZoom() || 0) < 15) mapInstance.setZoom(16);

      if (entry?.marker && window.google?.maps) {
        if (mapBounceTimer) clearTimeout(mapBounceTimer);
        entry.marker.setAnimation(google.maps.Animation.BOUNCE);
        mapBounceTimer = setTimeout(() => entry.marker.setAnimation(null), 650);
        google.maps.event.trigger(entry.marker, 'click');
      }
    };

    const showAllCurrentDayMapPoints = () => {
      mapDisplayFilter.value = `day-${currentDay.value || 1}`;
      markMapPointSelected(null);
      closeMapLocator();
      updateMapMarkers();
    };

    const probeSearch = TravelProbeSearch.create({
      probeQuery,
      probeResults,
      probeIsSearching,
      probePlace,
      probeSearchOpen,
      mapLocatorOpen,
      currentTrip,
      // mapInstance / infoWindow 會被 initGoogleMap 重新指派，必須用 getter 取。
      getMap: () => mapInstance,
      getInfoWindow: () => infoWindow,
      cleanLabelText,
      hasChineseTitle,
      hasForeignTitle,
      translateTitleToChinese,
      searchPlacesWithTranslation,
      // 以下宣告在本行之後，包一層避開 TDZ。
      getPlaceDetails: (id, lang) => getPlaceDetails(id, lang),
      loadGoogleMaps: () => loadGoogleMaps(),
      initGoogleMap: () => initGoogleMap(),
      isDayMapView,
      nextTick
    });

    const {
      clearProbeMarker,
      renderProbeMarker,
      focusProbePlace,
      clearProbeSearch,
      closeProbeSearchPanel,
      toggleProbeSearch,
      searchProbePlacesInput,
      selectProbePlace,
      searchProbeByQuery
    } = probeSearch;

    const getMapExportLinks = (place = {}) => {
      // 匯出文字改用與行程/住宿卡片點擊相同的地圖 App 邏輯。
      // 韓國旅程只保留 Naver Map App，不再輸出 Google Maps 導航網址。
      const title = String(place.name || place.title || place.name_ko || currentTrip.value?.name || '行程').trim();
      const address = String(place.address || '').trim();
      const queryText = [title, address, currentTrip.value?.city || ''].filter(Boolean).join(' ') || title;
      const lat = place.lat !== '' && place.lat != null ? Number(place.lat) : null;
      const lng = place.lng !== '' && place.lng != null ? Number(place.lng) : null;
      const encodedName = encodeURIComponent(title);
      const encodedQuery = encodeURIComponent(queryText || title);

      if (isKoreaTrip.value) {
        const naverApp = (lat != null && lng != null)
          ? `nmap://place?lat=${lat}&lng=${lng}&name=${encodedName}&appname=tripplanner`
          : `nmap://search?query=${encodedQuery}&appname=tripplanner`;

        return {
          app: naverApp,
          appLabel: 'Naver Map App'
        };
      }

      const googleApp = (lat != null && lng != null)
        ? `comgooglemaps://?daddr=${lat},${lng}&directionsmode=walking`
        : `comgooglemaps://?daddr=${encodedQuery}&directionsmode=walking`;

      return {
        app: googleApp,
        appLabel: 'Google Maps App'
      };
    };

    const appendMapLinksToExport = (place, indent = '    ') => {
      const links = getMapExportLinks(place);
      let text = '';
      if (links.app) text += `${indent}📱 ${links.appLabel}：${links.app}\n`;
      return text;
    };

    const openHotelMap = (hotel) => {
      if (!hotel) return;

      const name = String(hotel.name || '住宿').trim();
      const address = String(hotel.address || '').trim();
      const lat = hotel.lat !== '' && hotel.lat != null ? Number(hotel.lat) : null;
      const lng = hotel.lng !== '' && hotel.lng != null ? Number(hotel.lng) : null;
      const queryText = [name, address].filter(Boolean).join(' ') || name || '住宿';
      const encodedQuery = encodeURIComponent(queryText);

      if (isKoreaTrip.value) {
        openNaverMap({ name: queryText, nameKo: name, address, lat, lng });
        return;
      }

      if (lat != null && lng != null) {
        openMapWindow(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`);
        return;
      }

      openMapWindow(`https://www.google.com/maps/search/?api=1&query=${encodedQuery}`);
    };

    const mapInfoWindowActionHtml = ({ buttonId, label, color, desktopUrl = '' }) => {
      const commonStyle = `display:inline-block;background:${color};color:white;border:0;border-radius:8px;padding:7px 10px;font-weight:bold;font-size:12px;text-decoration:none;`;
      if (desktopUrl) {
        return `<a href="${escapeHtml(desktopUrl)}" target="_blank" rel="noopener noreferrer" style="${commonStyle}">${escapeHtml(label)}</a>`;
      }
      return `<button id="${buttonId}" style="${commonStyle}">${escapeHtml(label)}</button>`;
    };

    const showHotelInfoWindow = (hotel, marker) => {
      if (!infoWindow || !window.google) return;

      const buttonId = `open-hotel-map-${String(hotel.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const mapLabel = isKoreaTrip.value ? '開啟 Naver Map' : '開啟 Google Maps';
      const desktopUrl = isDesktopLayout() && isKoreaTrip.value
        ? TravelMaps.buildNaverWebPlaceUrl({
          name: hotel.name || '',
          nameKo: hotel.name || '',
          address: hotel.address || '',
          lat: hotel.lat,
          lng: hotel.lng
        })
        : '';

      infoWindow.setContent(
        `<div style="padding:8px; color:#111; max-width:230px;">
          <div style="display:flex;align-items:center;gap:4px;font-weight:bold;margin-bottom:4px;">${renderIcon('bed')} ${escapeHtml(hotel.name || '住宿')}</div>
          <div style="font-size:12px; color:#555; margin-bottom:3px;">${escapeHtml(hotelDayRangeLabel(hotel))}</div>
          <div style="font-size:12px; color:#555; margin-bottom:8px;">${escapeHtml(hotel.address || '')}</div>
          ${mapInfoWindowActionHtml({ buttonId, label: mapLabel, color: '#0d9488', desktopUrl })}
        </div>`
      );

      infoWindow.open(mapInstance, marker);

      if (!desktopUrl) {
        google.maps.event.addListenerOnce(infoWindow, 'domready', () => {
          const btn = document.getElementById(buttonId);
          if (btn) btn.onclick = () => openHotelMap(hotel);
        });
      }
    };

    const getMapDisplayDay = () => {
      if (!isDesktopLayout() && isDayMapView()) {
        return currentDay.value || 1;
      }
      const raw = String(mapDisplayFilter.value || 'all');
      if (!raw.startsWith('day-')) return null;
      const day = parseInt(raw.replace('day-', ''), 10);
      return Number.isFinite(day) && day > 0 ? day : null;
    };

    const applyMapDisplayFilter = () => {
      const day = getMapDisplayDay();
      if (day) {
        currentDay.value = day;
      }
      updateMapMarkers();
    };

    const { normalizeHexColor, shadeHexColor, makeMapPinIcon, makeHotelMapPinIcon, makeAirportMapPinIcon, makeAlternativeMapPinIcon } = TravelMaps;

    // 把座標幾乎重合的點散開成一個小圓，避免地圖上的數字疊成一團。
    // key 以小數 4 位（約 11 公尺）分組，同格內超過一個點就以等角度散開。
    const computeSpreadPositions = (list) => {
      const groups = new Map();
      list.forEach((it) => {
        const key = Number(it.lat).toFixed(4) + ',' + Number(it.lng).toFixed(4);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(it);
      });
      const positions = new Map();
      groups.forEach((members) => {
        if (members.length === 1) {
          const it = members[0];
          positions.set(it, { lat: Number(it.lat), lng: Number(it.lng) });
          return;
        }
        const R = 0.00018; // 約 20 公尺
        members.forEach((it, i) => {
          const ang = (2 * Math.PI * i) / members.length;
          const latRad = Number(it.lat) * Math.PI / 180;
          positions.set(it, {
            lat: Number(it.lat) + R * Math.cos(ang),
            lng: Number(it.lng) + R * Math.sin(ang) / Math.max(0.2, Math.cos(latRad))
          });
        });
      });
      return positions;
    };

    // 這個函式有 31 個呼叫點，而且每次都把所有 marker 拆掉重建、再 fitBounds 重新置中。
    // 單一使用者動作常常連續觸發好幾次（樂觀寫入一次、雲端回來再一次、watcher 又一次），
    // 每次都是完整重建加上地圖跳動。這裡先算出「這次要畫什麼」的指紋，內容沒變就整段跳過。
    // 只跳過重建，選取高亮與探點 marker 仍然照常套用。
    const buildMarkerSignature = (displayDay, items, alts, hotelList, airportList) => {
      // ★ order 與 time 一定要進指紋。
      // 單日模式下 marker 的標籤是「在清單中的第幾個」，而清單順序由
      // sortDayItemsByStoredOrder（order → time → name）決定。指紋漏掉這兩個欄位，
      // 拖曳排序或改時間之後指紋不變 → 短路生效 → marker 不重建 → 數字停在舊的。
      const one = (o) => [o.id, o.lat, o.lng, o.name, o.day, o.order, o.time, o.start_day, o.end_day].join('~');
      return [
        displayDay || 'all',
        items.map(one).join('|'),
        alts.map(one).join('|'),
        hotelList.map(one).join('|'),
        showMapHotels.value,
        showMapAirports.value,
        showMapAlternatives.value,
        airportList.map(point => [one(point), point.flightId, point.timeLabel, point.source.flightNo].join('~')).join('|')
      ].join('#');
    };

    const updateMapMarkers = () => {
      if (!mapInstance || !window.google) return;

      const displayDay = getMapDisplayDay();
      resolveMapAirports(displayDay);
      const hotelsToRender = getMapHotels(displayDay);
      const airportsToRender = getMapAirports(displayDay);
      const alternativeItemsToRender = getMapAlternatives(displayDay);
      let itemsToRender = itinerary.value.filter(item => shouldShowItineraryOnMap(item) && !isAlternativeItem(item));

      if (displayDay) {
        itemsToRender = itemsToRender.filter(item => (item.day ? parseInt(item.day,10) : 1) === displayDay);
        // ★ 單日模式的 marker 標籤是 index + 1，所以這裡的排序必須跟左邊清單一致。
        // itinerary.value 是後端回來的原始順序，不是顯示順序 —— 少了這一行，
        // 地圖上的 1~6 跟清單的第 1~6 筆對不起來（拖曳排序過的旅程一定會錯開）。
        // 「全部」模式標籤是天數，與順序無關，所以不必排。
        itemsToRender = sortDayItemsByStoredOrder(itemsToRender);
      }

      {
        const signature = buildMarkerSignature(displayDay, itemsToRender, alternativeItemsToRender, hotelsToRender, airportsToRender);
        if (signature === lastMarkerSignature && markers.length) {
          applyMapMarkerSelection();
          renderProbeMarker();
          return;
        }
        lastMarkerSignature = signature;
      }

      markers.forEach(m => m.setMap(null));
      markers = [];
      mapMarkerByPointKey.clear();
      if (mapBounceTimer) {
        clearTimeout(mapBounceTimer);
        mapBounceTimer = null;
      }

      const bounds = new google.maps.LatLngBounds();
      let hasPoint = false;

      // 「全部」模式（未指定單一天）時，標籤改成天數、並依天數上色，讓不同天一眼可分。
      const allDaysMode = !displayDay;
      const DAY_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#0ea5e9', '#f97316', '#a855f7', '#65a30d'];
      const dayColorOf = (d) => DAY_COLORS[((parseInt(d, 10) || 1) - 1) % DAY_COLORS.length];
      const dayNumOf = (item) => (item.day ? parseInt(item.day, 10) || 1 : 1);

      // 座標幾乎重合的點散開成小圓，避免數字疊成一團看不清。
      const displayPos = computeSpreadPositions(itemsToRender);

      itemsToRender.forEach((item, index) => {
        const pointKey = getMapPointKey('itinerary', item);
        const dayNum = dayNumOf(item);
        const baseColor = allDaysMode ? dayColorOf(dayNum) : '#ef4444';
        const labelText = allDaysMode ? String(dayNum) : String(index + 1);
        const marker = new google.maps.Marker({
          position: displayPos.get(item) || { lat: Number(item.lat), lng: Number(item.lng) },
          map: mapInstance,
          icon: makeMapPinIcon(baseColor),
          label: { text: labelText, color: '#1f2937', fontSize: '12px', fontWeight: '800' },
          zIndex: 850,
          title: item.name
        });

        marker.addListener("click", () => {
          const point = getCurrentDayMapPoints().find(candidate => candidate.key === pointKey);
          if (point) markMapPointSelected(point);

          if (isKoreaTrip.value) {
            const buttonId = `open-itinerary-map-${String(item.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '')}`;
            const desktopUrl = isDesktopLayout()
              ? TravelMaps.buildNaverWebPlaceUrl({
                name: item.name || '',
                nameKo: item.name_ko || item.nameKo || '',
                address: item.address || '',
                lat: item.lat,
                lng: item.lng
              })
              : '';
            infoWindow.setContent(
              `<div style="padding:8px; color:#111; max-width:240px;">
                <div style="font-weight:bold; margin-bottom:4px;">${escapeHtml(item.name || '')}</div>
                <div style="font-size:12px; color:#555; margin-bottom:8px;">${escapeHtml(formatTime(item.time)||'')} ${escapeHtml(getItineraryInfoText(item))}</div>
                ${mapInfoWindowActionHtml({ buttonId, label: '開啟 Naver Map', color: '#ef4444', desktopUrl })}
              </div>`
            );
            infoWindow.open(mapInstance, marker);

            if (!desktopUrl) {
              google.maps.event.addListenerOnce(infoWindow, 'domready', () => {
                const btn = document.getElementById(buttonId);
                if (btn) btn.onclick = () => openExternalMap(item);
              });
            }
            return;
          }

          // Naver 的 place_id 對 Google 沒有意義，退回用座標開圖。
          // 正常情況韓國行程走上面的 Naver 分支，這裡是旅程城市被改掉後的殘留資料。
          const link = item.place_id && !isNaverPlace(item)
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.name)}&query_place_id=${item.place_id}`
            : `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`;

          infoWindow.setContent(
            `<div style="padding:6px; color:#111">
              <b>${escapeHtml(item.name || '')}</b><br/>
              <span style="font-size:12px; color:#555">${escapeHtml(formatTime(item.time)||'')} ${escapeHtml(getItineraryInfoText(item))}</span><br/>
              <a href="${link}" target="_blank" style="color:#2563eb;">Google Maps</a>
            </div>`
          );
          infoWindow.open(mapInstance, marker);
        });

        mapMarkerByPointKey.set(pointKey, { marker, kind: 'itinerary', baseColor: baseColor, zIndex: 850 });
        markers.push(marker);
        bounds.extend(marker.getPosition());
        hasPoint = true;
      });


      alternativeItemsToRender.forEach(item => {
        const pointKey = getMapPointKey('alternative', item);
        const marker = new google.maps.Marker({
          position: { lat: Number(item.lat), lng: Number(item.lng) },
          map: mapInstance,
          icon: makeAlternativeMapPinIcon('#f59e0b'),
          zIndex: 850,
          title: item.name
        });

        marker.addListener("click", () => {
          const point = getCurrentDayMapPoints().find(candidate => candidate.key === pointKey);
          if (point) markMapPointSelected(point);
          if (isKoreaTrip.value) {
            const buttonId = `open-alt-map-${String(item.id || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '')}`;
            const desktopUrl = isDesktopLayout()
              ? TravelMaps.buildNaverWebPlaceUrl({
                name: item.name || '',
                nameKo: item.name_ko || item.nameKo || '',
                address: item.address || '',
                lat: item.lat,
                lng: item.lng
              })
              : '';
            infoWindow.setContent(
              `<div style="padding:8px; color:#111; max-width:240px;">
                <div style="font-weight:bold; margin-bottom:4px;">${escapeHtml(item.name || '')}</div>
                <div style="font-size:12px; color:#555; margin-bottom:8px;">${escapeHtml(formatTime(item.time)||'')} ${escapeHtml(getItineraryInfoText(item))}</div>
                ${mapInfoWindowActionHtml({ buttonId, label: '開啟 Naver Map', color: '#f59e0b', desktopUrl })}
              </div>`
            );
            infoWindow.open(mapInstance, marker);

            if (!desktopUrl) {
              google.maps.event.addListenerOnce(infoWindow, 'domready', () => {
                const btn = document.getElementById(buttonId);
                if (btn) btn.onclick = () => openExternalMap(item);
              });
            }
            return;
          }

          // Naver 的 place_id 對 Google 沒有意義，退回用座標開圖。
          // 正常情況韓國行程走上面的 Naver 分支，這裡是旅程城市被改掉後的殘留資料。
          const link = item.place_id && !isNaverPlace(item)
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.name)}&query_place_id=${item.place_id}`
            : `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`;

          infoWindow.setContent(
            `<div style="padding:6px; color:#111">
              <b>${escapeHtml(item.name || '')}</b><br/>
              <span style="font-size:12px; color:#555">${escapeHtml(formatTime(item.time)||'')} ${escapeHtml(getItineraryInfoText(item))}</span><br/>
              <a href="${link}" target="_blank" style="color:#2563eb;">Google Maps</a>
            </div>`
          );
          infoWindow.open(mapInstance, marker);
        });

        mapMarkerByPointKey.set(pointKey, { marker, kind: 'alternative', baseColor: '#f59e0b', zIndex: 850 });
        markers.push(marker);
        bounds.extend(marker.getPosition());
        hasPoint = true;
      });

      hotelsToRender.forEach(hotel => {
        const pointKey = getMapPointKey('hotel', hotel);
        const marker = new google.maps.Marker({
          position: { lat: Number(hotel.lat), lng: Number(hotel.lng) },
          map: mapInstance,
          icon: makeHotelMapPinIcon('#0d9488'),
          zIndex: 900,
          title: hotel.name || '住宿'
        });

        marker.addListener('click', () => {
          const point = getCurrentDayMapPoints().find(candidate => candidate.key === pointKey);
          if (point) markMapPointSelected(point);
          showHotelInfoWindow(hotel, marker);
        });

        mapMarkerByPointKey.set(pointKey, { marker, kind: 'hotel', baseColor: '#0d9488', zIndex: 900 });
        markers.push(marker);
        bounds.extend(marker.getPosition());
        hasPoint = true;
      });

      airportsToRender.forEach(point => {
        const marker = new google.maps.Marker({
          position: { lat: point.lat, lng: point.lng }, map: mapInstance,
          icon: makeAirportMapPinIcon('#64748b'),
          zIndex: 900, title: point.name
        });
        marker.addListener('click', () => {
          markMapPointSelected(point);
          const buttonId = 'open-airport-map';
          infoWindow.setContent(`<div style="padding:8px;color:#111;max-width:240px"><strong>${escapeHtml(point.name)}</strong><div style="margin:4px 0 8px">${escapeHtml(point.source.flightNo)} · ${escapeHtml(point.timeLabel)}</div>${mapInfoWindowActionHtml({ buttonId, label: '開啟機場地圖', color: '#64748b' })}</div>`);
          infoWindow.open(mapInstance, marker);
          google.maps.event.addListenerOnce(infoWindow, 'domready', () => {
            const button = document.getElementById(buttonId);
            if (button) button.onclick = () => openFlightAirport(point.flightId);
          });
        });
        mapMarkerByPointKey.set(point.key, { marker, kind: 'airport', baseColor: '#64748b', zIndex: 900 });
        markers.push(marker);
        bounds.extend(marker.getPosition());
        hasPoint = true;
      });

      // 地圖維持純 marker 檢視，避免路線線段讓小螢幕過亂。

      if (hasPoint) {
        mapInstance.fitBounds(bounds);
        if (markers.length === 1) mapInstance.setZoom(16);
      } else {
        mapInstance.setCenter({ lat: 23.6, lng: 121 });
        mapInstance.setZoom(8);
      }

      applyMapMarkerSelection();
      renderProbeMarker();
    };

    const fitBoundsToTrip = () => {
      mapDisplayFilter.value = 'all';
      markMapPointSelected(null);
      closeMapLocator();
      updateMapMarkers();
    };

    const renderDayMap = async () => {
      const trip = currentTrip.value;
      if (!trip || !(await loadGoogleMaps()) || !isDayMapView() ||
        String(currentTrip.value?.id || '') !== String(trip.id)) return false;
      try {
        initGoogleMap();
        return true;
      } catch (error) {
        console.warn('map initialization failed:', error);
        isMapReady.value = false;
        mapLoadStatus.value = 'error';
        return false;
      }
    };

    const retryDayMap = () => {
      if (mapLoadStatus.value === 'error') mapLoadStatus.value = 'idle';
      return switchDayViewMode('map');
    };

    const switchDayViewMode = async (mode) => {
      const previousMapCenter = mapInstance?.getCenter?.()?.toJSON?.() || null;
      const previousMapZoom = mapInstance?.getZoom?.();
      dayViewMode.value = mode === 'map' ? 'map' : 'list';
      await nextTick();

      if (dayViewMode.value === 'map') {
        mapDisplayFilter.value = `day-${currentDay.value || 1}`;
        const tripId = currentTrip.value?.id;
        if (!(await renderDayMap())) return;

        setTimeout(() => {
          if (isDayMapView() && currentTrip.value?.id === tripId && mapInstance && window.google) {
            google.maps.event.trigger(mapInstance, 'resize');
            updateMapMarkers();
            if (previousMapCenter && Number.isFinite(previousMapZoom)) {
              mapInstance.setCenter(previousMapCenter);
              mapInstance.setZoom(previousMapZoom);
            }
          }
        }, 100);
      } else {
        scheduleSortableInit();
      }
    };

    const fetchTrips = async () => {
      const t0 = performance.now();
      isLoading.value = true;
      try {
        const t_api0 = performance.now();
        const data = await apiGet({ type: 'trips' });
        const t_api1 = performance.now();

        console.log('fetchTrips api ms =', Math.round(t_api1 - t_api0), data);

        const localTrips = new Map(trips.value.map(item => [String(item.id), item]));
        trips.value = Array.isArray(data) ? data.map(item => {
          const local = localTrips.get(String(item.id));
          if (item?.shared_wallet_enabled == null && local?.shared_wallet_enabled != null) {
            return { ...item, shared_wallet_enabled: local.shared_wallet_enabled };
          }
          return item;
        }) : [];
        saveTripsCache();

        const t_assign = performance.now();
        console.log('fetchTrips assign ms =', Math.round(t_assign - t_api1));
      } catch (err) {
        console.error('fetchTrips failed:', err);
      } finally {
        console.log('fetchTrips total ms =', Math.round(performance.now() - t0));
        isLoading.value = false;
      }
    };

    const createTrip = async () => {
      const name = newTripName.value.trim();
      if(!name || isCreatingTrip.value) return false;

      isCreatingTrip.value = true;
      try {
        const id = generateId();
        const newTrip = {
          id,
          name,
          city: newTripCity.value.trim() || '',
          start_date: '',
          shared_wallet_enabled: false
        };

        trips.value.push(newTrip);
        newTripName.value = '';
        newTripCity.value = '';

        await postJSON({ action: 'add', type: 'trips', data: newTrip });
        return true;
      } finally {
        isCreatingTrip.value = false;
      }
    };

    const openCreateTripModal = () => {
      newTripName.value = '';
      newTripCity.value = '';
      showCreateTripModal.value = true;
    };

    const closeCreateTripModal = () => {
      showCreateTripModal.value = false;
    };

    const createTripFromModal = async () => {
      const created = await createTrip();
      if (created) closeCreateTripModal();
      return created;
    };

    const selectTrip = async (trip) => {
      if(!trip) return;

      moneyDisplayMode.value = 'personal';
      lastMoneyRefreshAt = 0;
      currentTrip.value = trip;
      syncCurrencySettingsFromTrip();

      itinerary.value = [];
      expenses.value = [];
      sharedWalletTransactions.value = [];
      personalLedgerManualEntries.value = [];
      selectedLedgerOwner.value = '';
      people.value = [];
      newSharedWalletDeposit.value = { date: defaultRegistrationDate(), person: '', amount: '', currency: 'TWD', note: '' };
      newSharedWalletPayment.value = { date: defaultRegistrationDate(), title: '', amount: '', currency: 'TWD', persons: [], category: '飲食', note: '' };
      hotels.value = [];
      flights.value = [];
      flightMeta.value = null;
      flightDataRevision++;
      showFlightModal.value = false;
      flightError.value = '';
      flightPageError.value = flightFailuresByTrip.get(String(trip.id)) || '';
      focusedFlightId.value = '';
      flightCountry.value = TravelFlights.countryFromCity(trip.city);
      if (currentTab.value === 'flights' && !flightCountry.value.eligible) currentTab.value = 'itinerary';
      hotelSearchQuery.value = '';
      hotelSearchResults.value = [];
      hotelSelectedPlaceData.value = null;
      newHotel.value = { start_day: 1, end_day: 1 };
      currentDay.value = 1;
      totalDays.value = 1;
      mapDisplayFilter.value = 'all';
      mapLocatorOpen.value = false;
      selectedMapPoint.value = null;
      clearProbeSearch();
      probeSearchOpen.value = false;

      currentView.value = 'app';

      const tripId = trip.id;
      loadTripCache(tripId);
      applyEntryDayByToday();

      await nextTick();
      if (String(currentTrip.value?.id || '') !== String(tripId)) return;
      scheduleSortableInit();

      if (isDayMapView()) {
        void renderDayMap();
      } else {
        updateMapMarkers();
      }

      loadPendingQueue(tripId);
      if (pendingSyncQueue.value.length) {
        flushPendingQueue().then(() => {
          if (String(currentTrip.value?.id || '') === String(tripId)) {
            fetchData({ autoSelectToday: true, force: true });
          }
        });
      } else {
        fetchData({ autoSelectToday: true });
      }
      saveLastView();
    };

    const exitTrip = () => {
      moneyDisplayMode.value = 'personal';
      lastMoneyRefreshAt = 0;
      currentView.value = 'lobby';
      currentTrip.value = null;
      flights.value = [];
      flightMeta.value = null;
      flightDataRevision++;
      showFlightModal.value = false;
      personalLedgerManualEntries.value = [];
      selectedLedgerOwner.value = '';
      pendingSyncQueue.value = [];
      syncStatus.value = 'synced';
      syncMessage.value = '';
      tripWeather.value = { status: 'idle' };
      mapDisplayFilter.value = 'all';
      mapLocatorOpen.value = false;
      selectedMapPoint.value = null;
      clearProbeSearch();
      probeSearchOpen.value = false;
      clearLastView();
      fetchTrips();
    };

    // 記住上次看到的旅程與分頁，重開直接回到原處（手機與桌面共用）。
    // 天數刻意不記憶：進行中的旅程一律以「今天」為準（applyEntryDayByToday），
    // 比停在上次看的那一天更合用。分頁內的選擇（例如準備清單的 owner）由各模組自己保存。
    const LAST_VIEW_KEY = 'travel_last_view';
    const saveLastView = () => {
      try {
        if (currentView.value === 'app' && currentTrip.value?.id) {
          localStorage.setItem(LAST_VIEW_KEY, JSON.stringify({
            tripId: String(currentTrip.value.id),
            tab: currentTab.value || 'itinerary'
          }));
        }
      } catch (e) {}
    };
    const clearLastView = () => {
      try { localStorage.removeItem(LAST_VIEW_KEY); } catch (e) {}
    };
    const restoreLastView = async () => {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(LAST_VIEW_KEY) || 'null'); } catch (e) {}
      if (!saved || !saved.tripId) return;
      const trip = trips.value.find(t => String(t.id) === String(saved.tripId));
      if (!trip) return;
      await selectTrip(trip);
      if (saved.tab) currentTab.value = saved.tab === 'flights' && !showFlightsTab.value ? 'itinerary' : saved.tab;
    };

    const deleteTripTotally = async () => {
      if(!confirm('確定刪除此旅程？此操作無法復原。')) return;
      await postJSON({ action: 'del', type: 'trips', id: currentTrip.value.id });
      exitTrip();
      await fetchTrips();
    };

    const cloneItineraryFromSelectedTrip = async () => {
      if (isCloningItinerary.value || !currentTrip.value?.id) return;
      const sourceId = String(cloneSourceTripId.value || '').trim();
      const targetId = String(currentTrip.value.id || '').trim();
      if (!sourceId) {
        alert('請先選擇要複製的來源旅程。');
        return;
      }
      if (sourceId === targetId) {
        alert('來源旅程不能和目前旅程相同。');
        return;
      }
      if (pendingSyncQueue.value.length > 0) {
        alert('目前有待同步項目，請先等待同步完成或重試同步後再複製行程。');
        return;
      }

      const sourceTrip = trips.value.find(trip => String(trip.id || '') === sourceId);
      const sourceName = sourceTrip?.name || '來源旅程';
      const targetName = currentTrip.value?.name || '目前旅程';
      const ok = confirm(
        `這會刪除「${targetName}」目前既有的正式行程、備案與住宿，\n` +
        `並從「${sourceName}」複製一份新的行程資料過來。\n\n` +
        `來源旅程不會被修改。\n` +
        `新複製的行程與住宿會使用全新的 ID。\n` +
        `花費、成員、共同錢包、準備清單不會被複製。\n\n` +
        `確定要繼續嗎？`
      );
      if (!ok) return;

      isCloningItinerary.value = true;
      try {
        const res = await postJSON({
          action: 'clone_itinerary_to_trip',
          sourceTripId: sourceId,
          targetTripId: targetId,
          overwrite: true
        }, { queueOnFail: false });

        if (!res || res.status === 'error') {
          throw new Error(res?.message || '行程複製失敗');
        }

        await fetchData({ force: true, autoSelectToday: true });
        alert(`已複製 ${res.itineraryCopied || 0} 筆行程 / 備案、${res.hotelsCopied || 0} 筆住宿。`);
      } catch (err) {
        console.error('clone itinerary failed:', err);
        alert(`行程複製失敗：${err?.message || err || '請稍後再試'}`);
      } finally {
        isCloningItinerary.value = false;
      }
    };

    const fetchData = async (options = {}) => {
      if(!currentTrip.value) return false;
      tripFetchRevision++;

      const tripId = currentTrip.value.id;
      const flightReadRevision = flightDataRevision;
      const t_start = performance.now();
      const showLoading = options.silent !== true;
      if (showLoading) isLoading.value = true;

      try {
        const t_api_start = performance.now();
        const params = { type: 'tripData', tripId };
        if (options.force) params.force = '1';
        const data = await apiGet(params);
        const t_api_end = performance.now();

        if (String(currentTrip.value?.id || '') !== String(tripId)) return false;

        console.log("tripData response ms =", Math.round(t_api_end - t_api_start));
        if (!data || data.status === 'error') {
          throw new Error(data?.message || 'tripData refresh failed');
        }

        const trip = data?.trip || null;
        if (trip && String(trip.id || '') !== String(tripId)) {
          throw new Error('tripData identity mismatch');
        }
        const itin = Array.isArray(data?.itinerary) ? data.itinerary : [];
        const exp  = Array.isArray(data?.expenses) ? data.expenses : [];
        const ppl  = Array.isArray(data?.people) ? data.people : [];
        const htl  = Array.isArray(data?.hotels) ? data.hotels : [];
        const walletPayload = Array.isArray(data?.sharedWalletTransactions)
          ? data.sharedWalletTransactions
          : (Array.isArray(data?.shared_wallet_transactions) ? data.shared_wallet_transactions : null);
        const ledgerPayload = Array.isArray(data?.personalLedgerEntries)
          ? data.personalLedgerEntries
          : [];
        itinerary.value = itin.map(normalizeItineraryRecord);
        expenses.value = exp.map(normalizeExpenseRecord);
        personalLedgerManualEntries.value = ledgerPayload.map(normalizeManualEntry);
        people.value = filterActualPeople(ppl);
        if (!people.value.length) people.value = [{id:'default', name:'我'}];
        syncPersonSelections();
        syncLedgerOwnerSelection();
        if (walletPayload) sharedWalletTransactions.value = walletPayload.map(normalizeSharedWalletTransaction);
        hotels.value = htl.map(normalizeHotelRecord);
        if (flightReadRevision === flightDataRevision) {
          flights.value = TravelFlights.normalizeFlights(data.flights, tripId);
          flightMeta.value = data.flightsMeta || null;
        }
        alternatives.value = [];

        if (trip) {
          currentTrip.value = { ...currentTrip.value, ...trip };
          syncCurrencySettingsFromTrip();
        }

        reconcilePendingQueueWithCloud({
          trips: trip ? [trip] : [],
          itinerary: itinerary.value,
          expenses: expenses.value,
          people: people.value,
          hotels: hotels.value,
          personalLedgerEntries: personalLedgerManualEntries.value,
          sharedWalletTransactions: walletPayload ? sharedWalletTransactions.value : null
        });

        manualTotalDays.value = 1;
        if (options.autoSelectToday) {
          applyEntryDayByToday();
        }

        await ensureAllDayOrdersSynced(tripId);
        if (String(currentTrip.value?.id || '') !== String(tripId)) return false;

        await nextTick();
        if (String(currentTrip.value?.id || '') !== String(tripId)) return false;
        scheduleSortableInit();

        if (isDayMapView()) {
          void renderDayMap();
        } else {
          updateMapMarkers();
        }

        saveTripCache(tripId);
        if (!options.skipWeather) {
          scheduleTripWeatherLoad(500);
          // 整趟一覽只在旅程載入時抓一次；切天不重抓（模組內另有快取）
          loadTripForecast().catch((err) => console.warn('loadTripForecast failed:', err));
        }
        lastMoneyRefreshAt = Date.now();
        return true;
      } finally {
        console.log("fetchData total ms =", Math.round(performance.now() - t_start));
        if (showLoading && String(currentTrip.value?.id || '') === String(tripId)) isLoading.value = false;
      }
    };

    const onDayClick = async (d) => {
      currentDay.value = d;
      rememberDay();
      mapLocatorOpen.value = false;
      selectedMapPoint.value = null;
      await nextTick();
      scheduleSortableInit();
      scheduleTripWeatherLoad(250);
    };

    // 左右滑動換天。只在手機的清單模式生效 —— 地圖模式的橫向拖曳屬於地圖平移，
    // 硬接會兩邊都不好用。
    //
    // ★ 只用 touchstart + touchend，不需要 touchmove：
    //   touchend 的 changedTouches[0] 就是最後位置。少一個高頻事件。
    // ★ 絕對不呼叫 preventDefault —— 一呼叫垂直捲動就卡住。
    let itinerarySwipeStart = null;

    const scrollActiveDayTabIntoView = () => {
      nextTick(() => {
        // ★ 只捲膠囊列自己，絕對不要用 el.scrollIntoView()。
        //
        // 依 CSSOM-View 規範，scrollIntoView 會由內往外捲動「每一層」祖先捲動容器，
        // 而 overflow:hidden 也算捲動容器 —— 它只是不讓「使用者」捲，程式照捲不誤。
        // #app.mobile-container 正是 overflow:hidden，又被裝飾用的雲朵 pseudo-element
        // 往右撐出橫向可捲範圍。最後一天的膠囊在膠囊列裡捲到底仍無法置中，
        // inline:'center' 就把剩下的差額推給祖先 —— 整個 App 連同藍色標頭一起左移，
        // 而且 overflow:hidden 讓使用者沒有任何辦法捲回來，得重新載入才復原。
        // （block:'nearest' 只保護了垂直軸，水平軸沒有等價的寫法。）
        const tabs = document.querySelector('.itinerary-day-tabs');
        const el = tabs && tabs.querySelector('.day-tab-active');
        if (!tabs || !el || typeof el.getBoundingClientRect !== 'function') return;

        // 不能用 el.offsetLeft：.day-btn-wrap 是 position: relative，它才是 button 的
        // offsetParent，offsetLeft 幾乎恆為 0，每一天都會算成「捲到最左」。
        // 改用 rect 差值換算回容器的內容座標，與 offsetParent 無關。
        const tabsRect = tabs.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const center = (elRect.left - tabsRect.left - tabs.clientLeft) + tabs.scrollLeft + elRect.width / 2;

        // 夾住上下界是這個修法的核心：捲不到的差額就是捲不到，不再外溢給祖先。
        const max = Math.max(0, tabs.scrollWidth - tabs.clientWidth);
        const left = Math.min(Math.max(center - tabs.clientWidth / 2, 0), max);
        if (typeof tabs.scrollTo === 'function') tabs.scrollTo({ left, behavior: 'smooth' });
        else tabs.scrollLeft = left;
      });
    };

    const onItineraryTouchStart = (event) => {
      itinerarySwipeStart = null;
      if (dayViewMode.value !== 'list') return;
      // 多指觸控整個放棄追蹤：常見的握法是一手滑動、另一手拇指靠在螢幕邊緣，
      // 這種情況下 touchend 觸發時 changedTouches[0] 不保證對應到起點記錄的
      // 那根手指，算出來的 dx/dy 沒有意義，卻有機率湊巧超過門檻而誤觸換天。
      if (!event || !event.touches || event.touches.length !== 1) return;
      const touch = event.touches[0];
      itinerarySwipeStart = { x: touch.clientX, y: touch.clientY, el: event.target };
    };

    const onItineraryTouchEnd = (event) => {
      const start = itinerarySwipeStart;
      itinerarySwipeStart = null;
      if (!start || dayViewMode.value !== 'list') return;
      // 放開時如果畫面上還有其他手指按著，代表這只是多指觸控裡先放開的那一根，
      // 理由同 onItineraryTouchStart —— changedTouches[0] 不保證是起點那根手指。
      if (event && event.touches && event.touches.length > 0) return;

      const touch = event && event.changedTouches && event.changedTouches[0];
      if (!touch) return;

      const intent = resolveSwipeIntent({
        dx: touch.clientX - start.x,
        dy: touch.clientY - start.y,
        startEl: start.el
      });
      if (!intent) return;

      // 邊界不繞回。resolveSwipeIntent 不知道現在第幾天，這兩行是呼叫端的責任。
      const day = parseInt(currentDay.value, 10) || 1;
      if (intent === 'prev' && day <= 1) return;
      if (intent === 'next' && day >= totalDays.value) return;

      onDayClick(intent === 'prev' ? day - 1 : day + 1);
      scrollActiveDayTabIntoView();
    };

    const onDayDblClick = (d) => {
      modalDay.value = d;
      if (d === 1) {
        const base = parseYMD(currentTrip.value?.start_date);
        dateInput.value = toYMD(base || new Date());
      }
      swapTargetDay.value = 0;
      showDayModal.value = true;
    };

    const closeDayModal = () => {
      showDayModal.value = false;
    };

    const applyDay1Date = async () => {
      const pick = parseYMD(dateInput.value);
      if (!pick || !currentTrip.value) {
        showDayModal.value = false;
        return;
      }

      const ymd = toYMD(pick);
      const tripId = currentTrip.value.id;
      const oldStartDate = currentTrip.value.start_date || '';
      const tripIdx = trips.value.findIndex(t => String(t.id) === String(tripId));
      const oldTripStartDate = tripIdx !== -1 ? (trips.value[tripIdx].start_date || '') : '';

      // 先更新前端畫面，讓日期立即生效。
      currentTrip.value.start_date = ymd;
      if (tripIdx !== -1) trips.value[tripIdx].start_date = ymd;
      showDayModal.value = false;
      scheduleTripCacheSave();
      scheduleTripsCacheSave();

      // 後端背景同步；失敗才回復前端資料。
      try {
        const res = await postJSON({
          action:'set_trip_start_date',
          type:'trips',
          tripId,
          start_date: ymd
        });

        if (res && res.status === 'error') {
          throw new Error(res.message || 'set_trip_start_date failed');
        }
      } catch (err) {
        console.error('applyDay1Date sync failed:', err);

        if (currentTrip.value && String(currentTrip.value.id) === String(tripId)) {
          currentTrip.value.start_date = oldStartDate;
        }
        if (tripIdx !== -1 && trips.value[tripIdx]) {
          trips.value[tripIdx].start_date = oldTripStartDate;
        }

        scheduleTripCacheSave();
        scheduleTripsCacheSave();
        alert('日期更新失敗，已回復原本日期，請稍後再試。');
      }
    };

    const swapWithDay = async () => {
      if (!currentTrip.value) return;

      const tripId = currentTrip.value.id;
      const dayA = parseInt(modalDay.value, 10);
      const dayB = parseInt(swapTargetDay.value, 10);
      if (!dayA || !dayB || dayA === dayB) return;

      const backupItinerary = itinerary.value.map(item => ({ ...item }));
      const backupCurrentDay = currentDay.value;
      const backupMapDisplayFilter = mapDisplayFilter.value;

      const selectedAIds = getOrderIds(tripId, dayA, false);
      const selectedBIds = getOrderIds(tripId, dayB, false);
      const alternativeAIds = getOrderIds(tripId, dayA, true);
      const alternativeBIds = getOrderIds(tripId, dayB, true);

      // 先更新前端畫面，讓天數交換立即生效。
      itinerary.value.forEach((item) => {
        const d = item.day ? parseInt(item.day, 10) || 1 : 1;
        if (d === dayA) {
          item.day = dayB;
          item.order = null;
        } else if (d === dayB) {
          item.day = dayA;
          item.order = null;
        }
      });

      setOrderIds(tripId, dayA, selectedBIds, false);
      setOrderIds(tripId, dayB, selectedAIds, false);
      setOrderIds(tripId, dayA, alternativeBIds, true);
      setOrderIds(tripId, dayB, alternativeAIds, true);

      currentDay.value = dayA;
      showDayModal.value = false;

      await nextTick();
      scheduleSortableInit();
      updateMapMarkers();
      scheduleTripCacheSave();

      // 後端背景同步；如果交換本身失敗，才回復前端資料。
      let swapCommitted = false;
      try {
        const res = await postJSON({
          action:'swap_days',
          tripId,
          dayA: String(dayA),
          dayB: String(dayB)
        });

        if (res && res.status === 'error') {
          throw new Error(res.message || 'swap_days failed');
        }
        swapCommitted = true;

        const orderResults = await Promise.allSettled([
          saveOrderToDB(tripId, dayA, selectedBIds, false),
          saveOrderToDB(tripId, dayB, selectedAIds, false),
          saveOrderToDB(tripId, dayA, alternativeBIds, true),
          saveOrderToDB(tripId, dayB, alternativeAIds, true)
        ]);

        const orderFailed = orderResults.some(r => r.status === 'rejected');
        if (orderFailed) {
          throw new Error('save swapped order failed');
        }
      } catch (err) {
        console.error('swapWithDay sync failed:', err);

        if (swapCommitted) {
          // 天數已經寫入 DB，但排序同步可能失敗；重新讀取 DB，避免前後端狀態不一致。
          alert('天數已交換，但排序同步可能失敗，系統會重新同步資料。');
          await fetchData();
          currentDay.value = dayA;
          return;
        }

        itinerary.value = backupItinerary.map(item => ({ ...item }));
        currentDay.value = backupCurrentDay;
        mapDisplayFilter.value = backupMapDisplayFilter;

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();

        alert('天數交換失敗，已回復原本資料，請稍後再試。');
      }
    };

    const addNewDay = () => {
      totalDays.value++;
      currentDay.value = totalDays.value;
      scheduleSortableInit();
    };

    const deleteDay = async (d) => {
      if (!currentTrip.value) return;
      if (!confirm(`刪除 Day ${d} 的所有行程？`)) return;

      const originalTotalDays = totalDays.value;
      isLoading.value = true;
      try {
        const tripId = currentTrip.value.id;

        const toDelete = itinerary.value.filter(it => (it.day ? parseInt(it.day,10) : 1) === d);
        for (const it of toDelete) {
          await postJSON({ action:'del', type:'itinerary', id: it.id });
        }
        itinerary.value = itinerary.value.filter(it => (it.day ? parseInt(it.day,10) : 1) !== d);

        const toShift = itinerary.value.filter(it => (it.day ? parseInt(it.day,10) : 1) > d);
        for (const it of toShift) {
          const newDay = (it.day ? parseInt(it.day,10) : 1) - 1;
          it.day = newDay;
          await postJSON({ action:'edit', type:'itinerary', data: { id: it.id, day: newDay, trip_id: tripId }});
        }

        await postJSON({ action:'clear_order', tripId, day: String(d) });

        for (let day = d; day <= originalTotalDays - 1; day++) {
          const selectedIds = getOrderIds(tripId, day, false);
          const alternativeIds = getOrderIds(tripId, day, true);
          if (selectedIds.length) await saveOrderToDB(tripId, day, selectedIds, false);
          if (alternativeIds.length) await saveOrderToDB(tripId, day, alternativeIds, true);
          if (!selectedIds.length && !alternativeIds.length) {
            await postJSON({ action:'clear_order', tripId, day: String(day) });
          }
        }

        await postJSON({ action:'clear_order', tripId, day: String(originalTotalDays) });

        totalDays.value = Math.max(1, originalTotalDays - 1);
        if (currentDay.value > totalDays.value) currentDay.value = totalDays.value;

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
      } finally {
        isLoading.value = false;
      }
    };

    const destroySortable = () => {
      if (sortable) {
        sortable.destroy();
        sortable = null;
      }
      if (alternativeSortable) {
        alternativeSortable.destroy();
        alternativeSortable = null;
      }
    };

    const getDomIds = (el) => {
      if (!el) return [];
      return Array.from(el.querySelectorAll('[data-id]'))
        .map(node => node.getAttribute('data-id'))
        .filter(Boolean);
    };

    const syncDragGroups = async () => {
      if (!currentTrip.value?.id) return;
      const day = currentDay.value;
      const selectedIds = getDomIds(itineraryListEl.value);
      const alternativeIds = getDomIds(alternativeListEl.value);

      selectedIds.forEach(id => {
        const item = itinerary.value.find(x => String(x.id) === String(id));
        if (item) {
          item.day = day;
          item.is_alternative = '';
        }
      });

      alternativeIds.forEach(id => {
        const item = itinerary.value.find(x => String(x.id) === String(id));
        if (item) {
          item.day = day;
          item.is_alternative = 'v';
        }
      });

      setOrderIds(currentTrip.value.id, day, selectedIds, false);
      setOrderIds(currentTrip.value.id, day, alternativeIds, true);

      scheduleTripCacheSave();
      updateMapMarkers();

      const edits = [...selectedIds, ...alternativeIds].map(id => {
        const item = itinerary.value.find(x => String(x.id) === String(id));
        if (!item) return Promise.resolve();
        return postJSON({
          action: 'edit',
          type: 'itinerary',
          data: {
            id: item.id,
            trip_id: currentTrip.value.id,
            day,
            is_alternative: item.is_alternative || ''
          }
        });
      });

      try {
        await Promise.allSettled(edits);
        await Promise.allSettled([
          saveOrderToDB(currentTrip.value.id, day, selectedIds, false),
          saveOrderToDB(currentTrip.value.id, day, alternativeIds, true)
        ]);
      } catch (e) {}
    };

    // 桌面版把 dayViewMode 固定在 'map'（清單與地圖同時顯示），不像手機版有獨立的
    // list 檢視。桌面 index.html 的掛載根節點帶 class="desktop-app"；手機版沒有這個
    // class，所以 isDesktopLayout() 在手機上永遠回傳 false，以下每個用到它的分支都會
    // 收斂回原本的手機行為，不影響手機。桌面只開放「正式行程」拖曳，備案維持不可拖曳。
    const isDesktopLayout = () => !!document.querySelector('.desktop-app');

    let lastSortableSignature = '';
    const initSortable = () => {
      if (!itineraryListEl.value || !alternativeListEl.value) {
        destroySortable();
        return;
      }
      const desktop = isDesktopLayout();
      if (currentTab.value !== 'itinerary' || (!desktop && dayViewMode.value !== 'list') || !currentTrip.value) {
        destroySortable();
        return;
      }

      const selectedIds = getDomIds(itineraryListEl.value).join('|');
      const alternativeIds = getDomIds(alternativeListEl.value).join('|');
      const signature = `${currentTrip.value.id}__${currentDay.value}__${selectedIds}__${alternativeIds}`;

      // 桌面不建立 alternativeSortable（見下方），所以不能沿用「兩個都存在」當作
      // 「已經初始化過」的判斷依據，否則桌面每次 scheduleSortableInit() 都會被判定
      // 成「還沒 ready」而重建。手機兩個 sortable 都會建立，這條件跟原本完全一樣。
      const sortablesReady = desktop ? !!sortable : !!(sortable && alternativeSortable);
      if (sortablesReady && lastSortableSignature === signature) return;

      destroySortable();
      lastSortableSignature = signature;

      const commonOptions = {
        group: 'itinerary-day-split',
        animation: 150,
        handle: '.drag-handle',
        draggable: '[data-id]',
        ghostClass: 'opacity-50',
        onEnd: async () => {
          await syncDragGroups();
          lastSortableSignature = `${currentTrip.value.id}__${currentDay.value}__${getDomIds(itineraryListEl.value).join('|')}__${getDomIds(alternativeListEl.value).join('|')}`;
        }
      };

      sortable = new Sortable(itineraryListEl.value, commonOptions);
      // 備案清單桌面版不給拖曳把手（見 desktop/index.html），這裡刻意不建立
      // alternativeSortable，避免使用者用鍵盤／輔助工具觸發時仍能拖動備案。
      if (!desktop) {
        alternativeSortable = new Sortable(alternativeListEl.value, commonOptions);
      }
    };

    let sortableInitTimer = null;
    const scheduleSortableInit = () => {
      clearTimeout(sortableInitTimer);
      sortableInitTimer = setTimeout(async () => {
        await nextTick();
        initSortable();
      }, 30);
    };

    const filteredItinerary = computed(() => getDayOrderedItems(currentDay.value, false));

    const filteredAlternatives = computed(() => getDayOrderedItems(currentDay.value, true));

    const getHotelsForDay = (day) => {
      const d = parseInt(day, 10) || 1;
      return hotels.value
        .filter(hotel => isHotelActiveOnDay(hotel, d))
        .slice()
        .sort((a, b) => {
          const sa = parseInt(a.start_day, 10) || 1;
          const sb = parseInt(b.start_day, 10) || 1;
          if (sa !== sb) return sa - sb;
          return String(a.name || '').localeCompare(String(b.name || ''));
        });
    };

    const currentDayHotels = computed(() => getHotelsForDay(currentDay.value));

    // 新增行程與路線查詢改成彈窗。兩者都只是顯示狀態，不影響任何資料。
    const showAddPlaceModal = ref(false);
    // 只有桌面版的搜尋框有掛這個 ref（手機版模板沒有），focus 呼叫用 ?. 保護。
    // 這顆彈窗沒有接 data-desktop-modal-mask，desktop/index.html 檔尾那套
    // 全域 focus-trap／Esc 攔截腳本認不到它，@keydown.esc 只有在 focus 落在
    // 彈窗子樹內才會被冒泡到——開窗當下 focus 還停在觸發用的「＋ 新增行程」
    // 按鈕（跟彈窗是手足關係，不在子樹內），Esc 不會生效，必須自己把 focus
    // 移進來一次。
    const desktopAddPlaceInputEl = ref(null);

    const openAddPlaceModal = () => {
      showAddPlaceModal.value = true;
      nextTick(() => {
        desktopAddPlaceInputEl.value?.focus({ preventScroll: true });
      });
    };

    const closeAddPlaceModal = () => {
      showAddPlaceModal.value = false;
      // 關窗時把還在飛的搜尋取消掉，否則回來的結果會落在已經關掉的下拉上
      cancelPendingPlaceSearch();
      searchResults.value = [];
    };

    /* ------------------------------------------------------------ 路線查詢 */
    // 沒有大眾運輸的路線 API 可用（Naver 沒開放、NCP Maps 只有開車），
    // 所以這裡只負責把兩個點組成深層連結，時間與班次由地圖 App 自己算。

    // 展開收合的狀態改由彈窗開關取代，模式跟 showAddPlaceModal 一致。
    const showRouteModal = ref(false);
    // 只有桌面版的彈窗根節點有掛這個 ref（手機版模板沒有），focus 呼叫用 ?. 保護。
    // 這顆彈窗跟新增行程彈窗一樣沒有接 data-desktop-modal-mask（背景 inert 的
    // 選擇器只認 .desktop-main 的直接子元素，這顆彈窗巢狀在 .desktop-itinerary
    // 底下更深，掛上去會把整個 section 連同彈窗自己設成 inert），@keydown.esc
    // 只有 focus 落在子樹內才會冒泡經過。.route-panel-body 內部四塊要「一字
    // 不改」地搬過來，不能在起點 select 上加 ref，所以改成開窗時用 querySelector
    // 找子樹裡第一個 select（就是起點欄位）撈出來聚焦。
    const routeModalEl = ref(null);
    const modalPresentation = ref({});
    const modalPresentationTimers = new Map();

    const clearModalPresentationTimer = (key) => {
      const timer = modalPresentationTimers.get(key);
      if (timer) window.clearTimeout(timer);
      modalPresentationTimers.delete(key);
    };

    const getModalCloseDuration = () => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
      const value = window.getComputedStyle(document.documentElement).getPropertyValue('--modal-close-dur');
      const duration = Number.parseFloat(value);
      return Number.isFinite(duration) ? duration : 150;
    };

    const isModalRendered = (key, isOpen) => Boolean(isOpen || modalPresentation.value[key] === 'closing');
    const modalPresentationClass = (key, isOpen) => ({
      'is-open': isOpen && modalPresentation.value[key] === 'open',
      'is-closing': !isOpen && modalPresentation.value[key] === 'closing'
    });
    const modalMaskPresentationClass = (key, isOpen) => ({
      't-modal-mask': true,
      ...modalPresentationClass(key, isOpen)
    });

    const watchModalPresentation = (key, source) => {
      watch(source, (isOpen) => {
        clearModalPresentationTimer(key);
        if (isOpen) {
          modalPresentation.value[key] = 'opening';
          nextTick(() => window.requestAnimationFrame(() => {
            if (source.value) modalPresentation.value[key] = 'open';
          }));
          return;
        }

        if (!modalPresentation.value[key]) return;
        modalPresentation.value[key] = 'closing';
        const closeDuration = getModalCloseDuration();
        if (closeDuration === 0) {
          delete modalPresentation.value[key];
          return;
        }
        modalPresentationTimers.set(key, window.setTimeout(() => {
          if (!source.value) delete modalPresentation.value[key];
          modalPresentationTimers.delete(key);
        }, closeDuration));
      }, { flush: 'sync' });
    };

    [
      ['create-trip', showCreateTripModal],
      ['add-place', showAddPlaceModal],
      ['route', showRouteModal],
      ['flight', showFlightModal],
      ['day', showDayModal],
      ['edit-place', showEditModal],
      ['edit-hotel', showEditHotelModal],
      ['edit-expense', showEditExpenseModal],
      ['edit-wallet', showEditWalletModal],
      ['edit-ledger', showEditPersonalLedgerModal],
      ['sync-debug', showSyncDebugModal]
    ].forEach(([key, source]) => watchModalPresentation(key, source));

    const openRouteModal = () => {
      showRouteModal.value = true;
      nextTick(() => {
        routeModalEl.value?.querySelector('select')?.focus({ preventScroll: true });
      });
    };

    const closeRouteModal = () => {
      showRouteModal.value = false;
    };

    const routeMode = ref('transit');
    const routeStartKey = ref('');
    const routeGoalKey = ref('');

    const ROUTE_MODES = Object.freeze([
      { key: 'transit', label: '大眾運輸' },
      { key: 'car', label: '開車' },
      { key: 'walk', label: '步行' }
    ]);

    const toRoutePoint = (source, key, label) => {
      const lat = source?.lat === '' || source?.lat == null ? null : Number(source.lat);
      const lng = source?.lng === '' || source?.lng == null ? null : Number(source.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { key, label, name: source.name || '', nameKo: source.name_ko || source.nameKo || '', lat, lng };
    };

    // 行程、當天住宿、前一晚住宿依序列出；連住不重複，沒有座標的不列入。
    const routePointOptions = computed(() => {
      const day = currentDay.value;
      const items = getDayOrderedItems(day, false)
        .map(it => toRoutePoint(it, `item:${it.id}`, `${it.time ? formatTime(it.time) + ' ' : ''}${it.name || ''}`.trim()))
        .filter(Boolean);
      const dayHotels = getHotelsForDay(day);
      const dayHotelIds = new Set(dayHotels.map(h => String(h.id)));
      const previousHotels = day > 1 ? getHotelsForDay(day - 1)
        .filter(h => !dayHotelIds.has(String(h.id))) : [];
      const hotelPoints = dayHotels
        .map(h => toRoutePoint(h, `hotel:${h.id}`, `🏠 ${h.name || ''}`.trim()))
        .filter(Boolean);
      const previousHotelPoints = previousHotels
        .map(h => toRoutePoint(h, `hotel:${h.id}`, `🏠 ${h.name || ''}`.trim()))
        .filter(Boolean);
      return [...items, ...hotelPoints, ...previousHotelPoints];
    });

    const resolveRoutePoint = (key) => (key ? routePointOptions.value.find(o => o.key === key) || null : null);

    const routeStartPoint = computed(() => resolveRoutePoint(routeStartKey.value));
    const routeGoalPoint = computed(() => resolveRoutePoint(routeGoalKey.value));
    const canOpenRoute = computed(() => !!routeStartPoint.value && !!routeGoalPoint.value
      && routeStartKey.value !== routeGoalKey.value);

    const routeMapLabel = computed(() => (isKoreaTrip.value ? 'Naver Map' : 'Google Maps'));

    const openRouteUrl = (url) => {
      if (!url) return;
      // nmap:// 不能用 window.open，會被當成無效網址；https 則照舊開新分頁。
      if (url.indexOf('nmap://') === 0) window.location.href = url;
      else openMapWindow(url);
    };

    const isMobileDevice = () => /android|iphone|ipad|ipod/i.test(String(navigator.userAgent || ''));

    const buildRouteUrl = ({ start, goal }) => {
      const payload = { mode: routeMode.value, start, goal };
      if (!isKoreaTrip.value) return TravelMaps.buildGoogleRouteUrl(payload);
      return TravelMaps.buildNaverRouteUrl({
        ...payload,
        appname: String(window.location?.host || 'travel'),
        // 桌機沒有 nmap:// 可以接，改用網頁版。
        useApp: isMobileDevice()
      });
    };

    const openRoute = () => {
      if (!routeStartPoint.value) { alert('請先選擇起點'); return; }
      if (!routeGoalPoint.value) { alert('請先選擇終點'); return; }
      if (!canOpenRoute.value) { alert('起點與終點不能是同一個地點'); return; }

      openRouteUrl(buildRouteUrl({ start: routeStartPoint.value, goal: routeGoalPoint.value }));
    };

    let searchTimeout = null;
    let placeSearchGeneration = 0;

    const cancelPendingPlaceSearch = () => {
      placeSearchGeneration += 1;
      if (searchTimeout) {
        clearTimeout(searchTimeout);
        searchTimeout = null;
      }
      isSearching.value = false;
    };

    const searchPlacesInput = async () => {
      const q = newPlace.value.trim();
      cancelPendingPlaceSearch();

      if (!q) {
        resetMapUrlResolveState();
        searchResults.value = [];
        translatedSearchHint.value = '';
        isCoordinateMode.value = false;
        isSearching.value = false;
        return;
      }

      const mapUrlInfo = TravelPlaces.classifySharedMapUrl(q);
      if (mapUrlInfo.supported) {
        await resolveSharedMapUrl(mapUrlInfo);
        return;
      }
      resetMapUrlResolveState();

      const coordRegex = /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/;
      if (coordRegex.test(q)) {
        isCoordinateMode.value = true;
        isSearching.value = false;
        translatedSearchHint.value = '';

        const parts = q.split(',');
        selectedLat.value = parseFloat(parts[0]);
        selectedLng.value = parseFloat(parts[1]);
        resolvedCoordName.value = '座標';
        return;
      } else {
        isCoordinateMode.value = false;
        selectedLat.value = null;
        selectedLng.value = null;
        resolvedCoordName.value = '';
      }

      selectedPlaceData.value = null;
      isSearching.value = true;
      const searchGeneration = placeSearchGeneration;

      searchTimeout = setTimeout(async () => {
        try {
          const out = await searchPlacesWithTranslation(q);
          if (searchGeneration !== placeSearchGeneration) return;
          searchResults.value = out.predictions || [];
          translatedSearchHint.value = out.hint || '';
          isSearching.value = false;
        } catch (err) {
          console.error(err);
          if (searchGeneration !== placeSearchGeneration) return;
          searchResults.value = [];
          isSearching.value = false;
        } finally {
          if (searchGeneration === placeSearchGeneration) searchTimeout = null;
        }
      }, 300);
    };

    const useCoordinateInput = () => {
      if (resolvedCoordName.value) newPlace.value = resolvedCoordName.value;
      addPlace();
    };

    const selectPlace = (item) => {
      newPlace.value = item.structured_formatting?.main_text || item.description || '';
      selectedPlaceData.value = item;
      searchResults.value = [];
      translatedSearchHint.value = '';
    };


    const addPlace = async () => {
      if (isAddingPlace.value) return;
      if(!currentTrip.value) return;

      const placeName = newPlace.value.trim();
      if(!placeName) return;
      if (TravelPlaces.classifySharedMapUrl(placeName).supported && !selectedPlaceData.value) return;

      isAddingPlace.value = true;

      const id = generateId();
      const d = currentDay.value;
      const tripId = currentTrip.value.id;
      const tripCity = currentTrip.value.city || '';
      const selectedPlaceSnapshot = selectedPlaceData.value ? { ...selectedPlaceData.value } : null;
      const selectedLatSnapshot = selectedLat.value;
      const selectedLngSnapshot = selectedLng.value;
      const noteSnapshot = '';
      const timeSnapshot = newTime.value || '';
      const typeSnapshot = normalizeItineraryType(newPlaceType.value);

      const item = {
        id,
        name: placeName,
        name_ko: '',
        type: typeSnapshot,
        address: '',
        day: d,
        lat: selectedLatSnapshot != null ? selectedLatSnapshot : (selectedPlaceSnapshot?.lat != null ? Number(selectedPlaceSnapshot.lat) : null),
        lng: selectedLngSnapshot != null ? selectedLngSnapshot : (selectedPlaceSnapshot?.lng != null ? Number(selectedPlaceSnapshot.lng) : null),
        place_id: selectedPlaceSnapshot?.place_id || '',
        message: noteSnapshot,
        time: timeSnapshot,
        trip_id: tripId,
        is_alternative: ''
      };

      const oldIds = getOrderIds(currentTrip.value.id, d).filter(x => String(x) !== String(id));
      const ids = oldIds.slice();
      ids.push(String(id));

      // 從這裡開始都在 try 裡：中途拋錯（例如 updateMapMarkers 碰到 Google Maps 問題）
      // 若沒被接住，isAddingPlace 會永遠停在 true，「新增」按鈕從此變灰且毫無提示。
      try {
        itinerary.value.push(item);
        setOrderIds(currentTrip.value.id, d, ids);

        newPlace.value = '';
        newNote.value = '';
        newTime.value = '';
        selectedPlaceData.value = null;
        searchResults.value = [];
        translatedSearchHint.value = '';
        selectedLat.value = null;
        selectedLng.value = null;
        isCoordinateMode.value = false;
        resolvedCoordName.value = '';

        // 走到這裡代表項目已經進到清單，關窗回去看結果。
        // 前面每一個驗證失敗都是 return，不會走到這裡 —— 失敗時彈窗會留著，
        // 錯誤訊息才不會跟著消失。
        closeAddPlaceModal();

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();
        const initialAddPromise = postJSON({ action:'add', type:'itinerary', data: item });
        const initialOrderPromise = saveOrderToDB(tripId, d, ids);

        // 樂觀寫入的畫面已經完成，先放行按鈕，雲端寫入繼續在背景跑（20260728.7 的設計）。
        isAddingPlace.value = false;

        await initialAddPromise;
        await initialOrderPromise;

        let lat = item.lat;
        let lng = item.lng;
        let placeId = item.place_id || '';
        let displayName = selectedPlaceSnapshot?.structured_formatting?.main_text || placeName;
        let nameKo = '';
        let address = selectedPlaceSnapshot?.address || selectedPlaceSnapshot?.description || '';

        if (isNaverPlace(selectedPlaceSnapshot)) {
          const naver = await resolveNaverPlace(selectedPlaceSnapshot);
          placeId = naver.placeId;
          displayName = naver.displayName || placeName;
          nameKo = naver.nameKo;
          address = naver.address;
          if (naver.lat != null) lat = naver.lat;
          if (naver.lng != null) lng = naver.lng;

          // Naver 的地址型分享網址只給得出道路名地址，沒有座標。這條分支不會掉到下面的
          // geocoder，所以在這裡補一次，否則行程點會存成沒有位置。
          if ((lat == null || lng == null) && address) {
            const [best] = await geocodePlaceCandidates(address);
            if (best && best.lat != null && best.lng != null) {
              lat = best.lat;
              lng = best.lng;
            }
          }
        } else if (selectedPlaceSnapshot?.place_id) {
          placeId = selectedPlaceSnapshot.place_id;

          const normalPlace = await getPlaceDetails(placeId, 'zh-TW');
          if (normalPlace) {
            displayName = normalPlace.name || placeName;
            address = normalPlace.formatted_address || '';
            if (normalPlace.geometry?.location) {
              lat = normalPlace.geometry.location.lat();
              lng = normalPlace.geometry.location.lng();
            }
          } else if (selectedPlaceSnapshot?.lat != null && selectedPlaceSnapshot?.lng != null) {
            lat = Number(selectedPlaceSnapshot.lat);
            lng = Number(selectedPlaceSnapshot.lng);
          }

          if (isKoreaTrip.value) {
            const koPlace = await getPlaceDetails(placeId, 'ko');
            if (koPlace) {
              nameKo = koPlace.name || '';
              if (!address) address = koPlace.formatted_address || '';
              if ((lat == null || lng == null) && koPlace.geometry?.location) {
                lat = koPlace.geometry.location.lat();
                lng = koPlace.geometry.location.lng();
              }
            }
          }
        } else if (selectedPlaceSnapshot?.lat != null && selectedPlaceSnapshot?.lng != null) {
          lat = Number(selectedPlaceSnapshot.lat);
          lng = Number(selectedPlaceSnapshot.lng);
          address = selectedPlaceSnapshot.address || selectedPlaceSnapshot.description || '';
          placeId = '';
        } else if (selectedLatSnapshot != null && selectedLngSnapshot != null) {
          lat = selectedLatSnapshot;
          lng = selectedLngSnapshot;
          placeId = '';
        } else if (window.google) {
          const geocoder = new google.maps.Geocoder();
          await new Promise((resolve) => {
            geocoder.geocode(
              { address: placeName + (tripCity ? " " + tripCity : "") },
              (results, status) => {
                if (status === 'OK' && results && results[0]) {
                  lat = results[0].geometry.location.lat();
                  lng = results[0].geometry.location.lng();
                  placeId = results[0].place_id || '';
                  address = results[0].formatted_address || '';
                }
                resolve();
              }
            );
          });
        }

        const updatedItem = {
          id,
          name: displayName || placeName,
          name_ko: nameKo || '',
          type: typeSnapshot,
          address: address || '',
          day: d,
          lat,
          lng,
          place_id: placeId,
          message: noteSnapshot,
          time: timeSnapshot,
          trip_id: tripId,
          order: item.order,
          is_alternative: ''
        };

        const idx = itinerary.value.findIndex(x => String(x.id) === String(id));
        if (idx !== -1) {
          itinerary.value.splice(idx, 1, updatedItem);
        }

        const res = await postJSON({ action:'edit', type:'itinerary', data: updatedItem });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'add itinerary failed');
        }

        updateMapMarkers();
        scheduleTripCacheSave();
      } catch (err) {
        console.error('addPlace sync failed:', err);

        const idx = itinerary.value.findIndex(x => String(x.id) === String(id));
        if (idx !== -1) itinerary.value.splice(idx, 1);

        const rollbackIds = getOrderIds(currentTrip.value.id, d).filter(x => String(x) !== String(id));
        setOrderIds(currentTrip.value.id, d, rollbackIds);
        try { await saveOrderToDB(currentTrip.value.id, d, rollbackIds); } catch(e) {}

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();

        alert('行程新增失敗，已取消剛剛新增的資料，請稍後再試。');
      } finally {
        isAddingPlace.value = false;
      }
    };

    const removePlace = async (id) => {
      const i = itinerary.value.findIndex(x => String(x.id) === String(id));
      const removedName = i !== -1 ? itinerary.value[i].name : '行程';
      const removedIsAlt = i !== -1 ? isAlternativeItem(itinerary.value[i]) : false;
      if (!confirm(removedIsAlt ? '確定刪除此備案？' : '確定刪除此行程？')) return;

      const removedDay = i !== -1 ? (itinerary.value[i].day ? parseInt(itinerary.value[i].day,10) : 1) : currentDay.value;
      if(i !== -1) itinerary.value.splice(i, 1);

      await postJSON({ action:'del', type:'itinerary', id });

      const ids = getOrderIds(currentTrip.value.id, removedDay, removedIsAlt).filter(x => String(x) !== String(id));
      setOrderIds(currentTrip.value.id, removedDay, ids, removedIsAlt);
      try { await saveOrderToDB(currentTrip.value.id, removedDay, ids, removedIsAlt); } catch(e){}

      await nextTick();
      scheduleSortableInit();
      updateMapMarkers();
    };


    const removeAlternative = async (id) => {
      if (isDeletingAlternative.value) return;
      if (!confirm('確定刪除此備案？')) return;

      isDeletingAlternative.value = true;

      const idx = itinerary.value.findIndex(x => String(x.id) === String(id));
      const backup = idx !== -1 ? { ...itinerary.value[idx] } : null;
      if (idx !== -1) itinerary.value.splice(idx, 1);
      scheduleTripCacheSave();

      try {
        const res = await postJSON({ action:'del', type:'itinerary', id });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'delete alternative failed');
        }
      } catch (err) {
        console.error('removeAlternative failed:', err);
        if (backup) itinerary.value.splice(idx < 0 ? itinerary.value.length : idx, 0, backup);
        scheduleTripCacheSave();
        alert('備案刪除失敗，請稍後再試。');
      } finally {
        isDeletingAlternative.value = false;
      }
    };

    const promoteAlternativeToItinerary = async (alt) => {
      if (isPromotingAlternative.value) return;
      if (!currentTrip.value?.id || !alt?.id || !isAlternativeItem(alt)) return;
      if (!confirm(`將「${alt.name || '此備案'}」轉為正式行程？`)) return;

      const id = String(alt.id);
      const tripId = currentTrip.value.id;
      const day = alt.day ? parseInt(alt.day, 10) || currentDay.value : currentDay.value;
      const idx = itinerary.value.findIndex(item => String(item.id) === id);
      if (idx < 0) return;

      isPromotingAlternative.value = true;
      const backupItinerary = itinerary.value.map(item => ({ ...item }));
      const alternativeIds = getOrderIds(tripId, day, true).filter(itemId => String(itemId) !== id);
      const itineraryIds = getOrderIds(tripId, day, false).filter(itemId => String(itemId) !== id);
      itineraryIds.push(id);
      let editCommitted = false;

      itinerary.value[idx].is_alternative = '';
      itinerary.value[idx].order = null;
      setOrderIds(tripId, day, alternativeIds, true);
      setOrderIds(tripId, day, itineraryIds, false);
      currentDay.value = day;

      await nextTick();
      scheduleSortableInit();
      updateMapMarkers();
      scheduleTripCacheSave();

      try {
        const res = await postJSON({
          action: 'edit',
          type: 'itinerary',
          data: { id, trip_id: tripId, day, is_alternative: '' }
        });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'promote alternative failed');
        }
        editCommitted = true;

        const orderResults = await Promise.allSettled([
          saveOrderToDB(tripId, day, alternativeIds, true),
          saveOrderToDB(tripId, day, itineraryIds, false)
        ]);
        if (orderResults.some(result => result.status === 'rejected')) {
          throw new Error('save promoted itinerary order failed');
        }
      } catch (err) {
        console.error('promoteAlternativeToItinerary failed:', err);
        itinerary.value = backupItinerary.map(item => ({ ...item }));

        if (editCommitted) {
          const rollbackAlternativeIds = getOrderIds(tripId, day, true);
          const rollbackItineraryIds = getOrderIds(tripId, day, false);
          try {
            await postJSON({
              action: 'edit',
              type: 'itinerary',
              data: { id, trip_id: tripId, day, is_alternative: 'v' }
            });
            await Promise.allSettled([
              saveOrderToDB(tripId, day, rollbackAlternativeIds, true),
              saveOrderToDB(tripId, day, rollbackItineraryIds, false)
            ]);
          } catch (rollbackErr) {
            console.error('promote alternative rollback failed:', rollbackErr);
          }
        }

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();
        alert('轉為正式行程失敗，已回復原本備案。');
      } finally {
        isPromotingAlternative.value = false;
      }
    };

    const moveItineraryToAlternative = async (place) => {
      if (isPromotingAlternative.value) return;
      if (!currentTrip.value?.id || !place?.id || isAlternativeItem(place)) return;
      if (!confirm(`將「${place.name || '此行程'}」轉為備案？`)) return;

      const id = String(place.id);
      const tripId = currentTrip.value.id;
      const day = place.day ? parseInt(place.day, 10) || currentDay.value : currentDay.value;
      const idx = itinerary.value.findIndex(item => String(item.id) === id);
      if (idx < 0) return;

      isPromotingAlternative.value = true;
      const backupItinerary = itinerary.value.map(item => ({ ...item }));
      const itineraryIds = getOrderIds(tripId, day, false).filter(itemId => String(itemId) !== id);
      const alternativeIds = getOrderIds(tripId, day, true).filter(itemId => String(itemId) !== id);
      alternativeIds.push(id);
      let editCommitted = false;

      itinerary.value[idx].is_alternative = 'v';
      itinerary.value[idx].order = null;
      setOrderIds(tripId, day, itineraryIds, false);
      setOrderIds(tripId, day, alternativeIds, true);
      currentDay.value = day;

      await nextTick();
      scheduleSortableInit();
      updateMapMarkers();
      scheduleTripCacheSave();

      try {
        const res = await postJSON({
          action: 'edit',
          type: 'itinerary',
          data: { id, trip_id: tripId, day, is_alternative: 'v' }
        });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'move itinerary to alternative failed');
        }
        editCommitted = true;

        const orderResults = await Promise.allSettled([
          saveOrderToDB(tripId, day, itineraryIds, false),
          saveOrderToDB(tripId, day, alternativeIds, true)
        ]);
        if (orderResults.some(result => result.status === 'rejected')) {
          throw new Error('save alternative order failed');
        }
      } catch (err) {
        console.error('moveItineraryToAlternative failed:', err);
        itinerary.value = backupItinerary.map(item => ({ ...item }));

        if (editCommitted) {
          const rollbackItineraryIds = getOrderIds(tripId, day, false);
          const rollbackAlternativeIds = getOrderIds(tripId, day, true);
          try {
            await postJSON({
              action: 'edit',
              type: 'itinerary',
              data: { id, trip_id: tripId, day, is_alternative: '' }
            });
            await Promise.allSettled([
              saveOrderToDB(tripId, day, rollbackItineraryIds, false),
              saveOrderToDB(tripId, day, rollbackAlternativeIds, true)
            ]);
          } catch (rollbackErr) {
            console.error('move itinerary rollback failed:', rollbackErr);
          }
        }

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();
        alert('轉為備案失敗，已回復原本正式行程。');
      } finally {
        isPromotingAlternative.value = false;
      }
    };


    const openExternalMap = (p) => {
      if (isKoreaTrip.value) {
        const lat = p.lat !== '' && p.lat != null ? Number(p.lat) : null;
        const lng = p.lng !== '' && p.lng != null ? Number(p.lng) : null;
        const cleanName = TravelPlaces.extractLikelyPlaceName(p.name || '');
        openNaverMap({
          name: cleanName,
          nameKo: p.name_ko || '',
          address: p.address || '',
          lat,
          lng
        });
        return;
      }

      if (p.place_id && !isNaverPlace(p)) {
        openMapWindow(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}&query_place_id=${p.place_id}`);
        return;
      }
      if (p.lat && p.lng) {
        openMapWindow(`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`);
        return;
      }
      openMapWindow(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((p.name||'') + ' ' + (currentTrip.value?.city||''))}`);
    };

    const openEditModal = (p) => {
      if (!p || !p.id) return;
      const parsedMessage = parseItineraryMessage(p.message);
      editPlaceId.value = String(p.id);
      editPlace.value = {
        name: String(p.name || ''),
        type: getItineraryType(p),
        time: formatTime(p.time || ''),
        message: parsedMessage.note,
        day: p.day ? parseInt(p.day, 10) : 1,
        transport: parsedMessage.transport
      };
      showEditModal.value = true;
    };

    const closeEditModal = () => {
      showEditModal.value = false;
    };

    const saveEditPlace = async () => {
      if (!currentTrip.value) return;
      const id = editPlaceId.value;
      if (!id) return;

      const idx = itinerary.value.findIndex(x => String(x.id) === String(id));
      if (idx < 0) {
        showEditModal.value = false;
        return;
      }

      const tripId = currentTrip.value.id;
      const backupItinerary = itinerary.value.map(item => ({ ...item }));
      const backupCurrentDay = currentDay.value;
      const newDay = editPlace.value.day ? parseInt(editPlace.value.day, 10) : 1;
      const oldDay = itinerary.value[idx].day ? parseInt(itinerary.value[idx].day, 10) : 1;
      const currentIsAlt = isAlternativeItem(itinerary.value[idx]);
      const editedType = normalizeItineraryType(editPlace.value.type);
      const storedMessage = serializeItineraryMessage(editedType, editPlace.value.message, editPlace.value.transport);

      // 先更新前端，讓編輯結果立即顯示。
      itinerary.value[idx].name = editPlace.value.name || '';
      itinerary.value[idx].type = editedType;
      itinerary.value[idx].time = editPlace.value.time || '';
      itinerary.value[idx].message = storedMessage;
      itinerary.value[idx].day = newDay;
      if (oldDay !== newDay) itinerary.value[idx].order = null;

      if (oldDay !== newDay) {
        const oldIds = getOrderIds(tripId, oldDay, currentIsAlt).filter(x => String(x) !== String(id));
        setOrderIds(tripId, oldDay, oldIds, currentIsAlt);

        const newIds = getOrderIds(tripId, newDay, currentIsAlt).filter(x => String(x) !== String(id));
        newIds.push(String(id));
        setOrderIds(tripId, newDay, newIds, currentIsAlt);

        currentDay.value = newDay;
      }

      showEditModal.value = false;
      await nextTick();
      scheduleSortableInit();
      updateMapMarkers();
      scheduleTripCacheSave();

      // 後端背景同步；失敗才回復前端資料。
      try {
        const editedItem = itinerary.value.find(x => String(x.id) === String(id));
        if (!editedItem) throw new Error('edited itinerary item missing');

        const res = await postJSON({
          action: 'edit',
          type: 'itinerary',
          data: {
            id,
            trip_id: tripId,
            name: editedItem.name || '',
            type: getItineraryType(editedItem),
            address: editedItem.address || '',
            lat: editedItem.lat ?? '',
            lng: editedItem.lng ?? '',
            place_id: editedItem.place_id || '',
            time: editedItem.time || '',
            message: editedItem.message || '',
            day: newDay,
            is_alternative: currentIsAlt ? 'v' : ''
          }
        });

        if (res && res.status === 'error') {
          throw new Error(res.message || 'edit itinerary failed');
        }

        if (oldDay !== newDay) {
          const oldIds = getOrderIds(tripId, oldDay, currentIsAlt).filter(x => String(x) !== String(id));
          const newIds = getOrderIds(tripId, newDay, currentIsAlt);
          await Promise.allSettled([
            saveOrderToDB(tripId, oldDay, oldIds, currentIsAlt),
            saveOrderToDB(tripId, newDay, newIds, currentIsAlt)
          ]);
        }
      } catch (err) {
        console.error('saveEditPlace sync failed:', err);

        itinerary.value = backupItinerary.map(item => ({ ...item }));
        currentDay.value = backupCurrentDay;

        await nextTick();
        scheduleSortableInit();
        updateMapMarkers();
        scheduleTripCacheSave();

        alert('行程修改失敗，已回復原本資料，請稍後再試。');
      }
    };

    const normalExpenseRecords = computed(() => {
      return expenses.value
        .filter(e => !isLegacyPublicAccountExpense(e))
        .slice()
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || expenseCreatedTime(b) - expenseCreatedTime(a));
    });


    const sharedWalletEnabled = computed(() => parseBooleanFlag(currentTrip.value?.shared_wallet_enabled));

    const toggleMoneyDisplayMode = () => {
      if (!sharedWalletEnabled.value) return;
      moneyDisplayMode.value = moneyDisplayMode.value === 'personal' ? 'wallet' : 'personal';
    };

    const sharedWalletRecords = computed(() => {
      return sharedWalletTransactions.value
        .filter(item => (item.type === 'deposit' || item.type === 'payment') && Number(item.amount) > 0)
        .slice()
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    });

    const visibleSharedWalletRecords = computed(() => (
      filterSharedWalletRecords(sharedWalletRecords.value, walletEntryMode.value)
    ));

    const sharedWalletDeposits = computed(() => sharedWalletRecords.value.filter(item => item.type === 'deposit'));
    const sharedWalletPayments = computed(() => sharedWalletRecords.value.filter(item => item.type === 'payment'));
    const sharedWalletDepositTotal = computed(() => sharedWalletDeposits.value.reduce((sum, item) => sum + convertAmountToTwd(item, currentTrip.value), 0));
    const sharedWalletPaymentTotal = computed(() => sharedWalletPayments.value.reduce((sum, item) => sum + convertAmountToTwd(item, currentTrip.value), 0));
    const sharedWalletBalance = computed(() => sharedWalletDepositTotal.value - sharedWalletPaymentTotal.value);
    const personalLedgerEntries = computed(() => buildPersonalLedgerEntries({
      owner: selectedLedgerOwner.value,
      people: ledgerPeople.value,
      expenses: normalExpenseRecords.value,
      walletTransactions: sharedWalletRecords.value,
      manualEntries: personalLedgerManualEntries.value
    }));
    const personalLedgerDerivedTotal = computed(() => personalLedgerEntries.value
      .filter(item => item.source !== 'manual')
      .reduce((sum, item) => sum + convertAmountToTwd(item, currentTrip.value), 0));
    const personalLedgerManualTotal = computed(() => personalLedgerEntries.value
      .filter(item => item.source === 'manual')
      .reduce((sum, item) => sum + convertAmountToTwd(item, currentTrip.value), 0));
    const personalLedgerTotal = computed(() => personalLedgerDerivedTotal.value + personalLedgerManualTotal.value);
    const personalLedgerCategoryAnalysis = computed(() => buildPersonalLedgerCategoryAnalysis(
      personalLedgerEntries.value,
      entry => convertAmountToTwd(entry, currentTrip.value)
    ));
    const sharedWalletMemberBalances = computed(() => {
      const names = Array.from(new Set(
        people.value
          .map(person => normalizePersonName(person.name))
          .filter(Boolean)
      ));
      const balances = {};
      names.forEach(name => { balances[name] = 0; });

      sharedWalletDeposits.value.forEach(item => {
        const person = normalizePersonName(item.person);
        const amount = convertAmountToTwd(item, currentTrip.value);
        if (balances[person] === undefined || amount <= 0) return;
        balances[person] += amount;
      });

      sharedWalletPayments.value.forEach(item => {
        const selectedPeople = normalizeSharedWalletPeople(item.person)
          .filter(name => balances[name] !== undefined);
        const amount = convertAmountToTwd(item, currentTrip.value);
        if (amount <= 0) return;

        if (selectedPeople.length) {
          const selectedShare = amount / selectedPeople.length;
          selectedPeople.forEach(name => { balances[name] -= selectedShare; });
          return;
        }

        if (!names.length) return;
        const share = amount / names.length;
        names.forEach(name => { balances[name] -= share; });
      });

      return names.map(name => ({ name, balance: balances[name] }));
    });

    const filteredExpenses = computed(() => normalExpenseRecords.value);
    const expenseRecordDateLabel = item => recordCreatedDateLabel(item);
    const walletRecordDateLabel = item => walletTransactionDateLabel(item);

    const filteredCategoryAnalysis = computed(() => {
      const stats = {};
      filteredExpenses.value.forEach(e => {
        const cat = e.category || '未分類';
        stats[cat] = (stats[cat] || 0) + convertAmountToTwd(e, currentTrip.value);
      });
      return Object.entries(stats).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
    });

    const filteredDayExpenseAnalysis = computed(() => {
      const stats = {};
      filteredExpenses.value.forEach(e => {
        const day = e.day ? parseInt(e.day, 10) || 1 : 1;
        stats[day] = (stats[day] || 0) + convertAmountToTwd(e, currentTrip.value);
      });
      return Object.entries(stats).map(([day, total]) => ({ day: Number(day), total })).sort((a, b) => a.day - b.day);
    });

    const filteredPayerExpenseAnalysis = computed(() => {
      const stats = {};
      filteredExpenses.value.forEach(e => {
        const payer = e.payer || '未指定';
        stats[payer] = (stats[payer] || 0) + convertAmountToTwd(e, currentTrip.value);
      });
      return Object.entries(stats).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
    });


    const hotelExtraCandidates = async (keyword) => {
      const mapUrlInfo = TravelPlaces.classifySharedMapUrl(keyword);
      if (mapUrlInfo.supported) {
        try {
          const { candidate } = await resolveSharedMapUrlCandidate(mapUrlInfo);
          return [candidate];
        } catch (err) {
          console.warn('resolve hotel map url failed:', err);
          return [];
        }
      }
      return await naverTranslatedCandidates(keyword);
    };

    const {
      search: searchHotelPlacesInput,
      clearDropdown: clearHotelSearchDropdown
    } = TravelPlaces.createPredictionSearch({
      query: hotelSearchQuery,
      results: hotelSearchResults,
      isSearching: hotelIsSearching,
      selectedPlaceData: hotelSelectedPlaceData,
      ensureService: ensureAutocompleteService,
      types: ['establishment'],
      extraCandidates: hotelExtraCandidates
    });

    const selectHotelPlace = (item) => {
      hotelSearchQuery.value = item.structured_formatting?.main_text || '';
      hotelSelectedPlaceData.value = item;
      clearHotelSearchDropdown();
    };

    const {
      search: searchEditHotelPlacesInput,
      clearDropdown: clearEditHotelSearchDropdown
    } = TravelPlaces.createPredictionSearch({
      query: editHotelSearchQuery,
      results: editHotelSearchResults,
      isSearching: editHotelIsSearching,
      selectedPlaceData: editHotelSelectedPlaceData,
      ensureService: ensureAutocompleteService,
      types: ['establishment'],
      clearSelectionOnType: true,
      extraCandidates: naverTranslatedCandidates
    });

    const selectEditHotelPlace = async (item) => {
      const mainText = item.structured_formatting?.main_text || item.description || '';
      editHotelSearchQuery.value = mainText;
      clearEditHotelSearchDropdown();

      const selected = {
        place_id: item.place_id || '',
        name: mainText,
        address: item.structured_formatting?.secondary_text || item.description || '',
        lat: null,
        lng: null
      };

      editHotelSelectedPlaceData.value = selected;

      try {
        if (isNaverPlace(item)) {
          const naver = await resolveNaverPlace(item);
          selected.name = naver.displayName || selected.name;
          selected.address = naver.address || selected.address;
          selected.lat = naver.lat;
          selected.lng = naver.lng;
        } else if (item.place_id) {
          const place = await getPlaceDetails(item.place_id, 'zh-TW');
          if (place) {
            selected.name = place.name || selected.name;
            selected.address = place.formatted_address || selected.address;
            if (place.geometry?.location) {
              selected.lat = place.geometry.location.lat();
              selected.lng = place.geometry.location.lng();
            }
          }
        }
      } catch (err) {
        console.error('selectEditHotelPlace detail failed:', err);
      }

      editHotel.value.name = selected.name || editHotel.value.name;
      editHotel.value.address = selected.address || editHotel.value.address;
      editHotelSelectedPlaceData.value = { ...selected };
    };

    const addHotel = async () => {
      if (isAddingHotel.value) return;
      if (!currentTrip.value?.id) return;

      const startDay = parseInt(newHotel.value.start_day, 10) || 1;
      const endDay = parseInt(newHotel.value.end_day, 10) || startDay;
      const safeStart = Math.min(startDay, endDay);
      const safeEnd = Math.max(startDay, endDay);
      const keyword = hotelSearchQuery.value.trim();
      const selectedHotelSnapshot = hotelSelectedPlaceData.value ? { ...hotelSelectedPlaceData.value } : null;

      if (!keyword && !selectedHotelSnapshot?.place_id && selectedHotelSnapshot?.lat == null) {
        alert('請先搜尋並選擇住宿地點');
        return;
      }

      if (hasHotelOverlap(safeStart, safeEnd)) {
        alert('住宿區間與既有住宿重疊，請調整 Day 起迄');
        return;
      }

      isAddingHotel.value = true;

      try {
        let placeId = selectedHotelSnapshot?.place_id || '';
        let displayName = selectedHotelSnapshot?.structured_formatting?.main_text || selectedHotelSnapshot?.name || keyword;
        let address = selectedHotelSnapshot?.address || selectedHotelSnapshot?.description || '';
        let lat = selectedHotelSnapshot?.lat != null && selectedHotelSnapshot.lat !== '' ? Number(selectedHotelSnapshot.lat) : null;
        let lng = selectedHotelSnapshot?.lng != null && selectedHotelSnapshot.lng !== '' ? Number(selectedHotelSnapshot.lng) : null;

        if (isNaverPlace(selectedHotelSnapshot)) {
          const naver = await resolveNaverPlace(selectedHotelSnapshot);
          placeId = naver.placeId;
          displayName = naver.displayName || displayName;
          address = naver.address || address;
          if (naver.lat != null) lat = naver.lat;
          if (naver.lng != null) lng = naver.lng;
        } else if (placeId) {
          const place = await getPlaceDetails(placeId, 'zh-TW');
          if (place) {
            displayName = place.name || displayName;
            address = place.formatted_address || '';
            if (place.geometry?.location) {
              lat = place.geometry.location.lat();
              lng = place.geometry.location.lng();
            }
          }
        }

        if ((lat == null || lng == null) && window.google && keyword) {
          const geocoder = new google.maps.Geocoder();
          await new Promise((resolve) => {
            geocoder.geocode(
              { address: keyword + (currentTrip.value?.city ? ' ' + currentTrip.value.city : '') },
              (results, status) => {
                if (status === 'OK' && results && results[0]) {
                  displayName = results[0].name || displayName;
                  address = results[0].formatted_address || address;
                  lat = results[0].geometry.location.lat();
                  lng = results[0].geometry.location.lng();
                  placeId = results[0].place_id || placeId;
                }
                resolve();
              }
            );
          });
        }

        if (lat == null || lng == null) {
          alert('找不到住宿座標，請重新選擇地點');
          return;
        }

        const item = normalizeHotelRecord({
          id: generateId(),
          trip_id: currentTrip.value.id,
          name: displayName || keyword || '住宿',
          start_day: safeStart,
          end_day: safeEnd,
          lat,
          lng,
          place_id: placeId,
          address,
          note: ''
        });

        const res = await postJSON({ action: 'add', type: 'hotels', data: item });
        if (res && res.status === 'error') {
          console.error('add hotel failed:', res.message || res);
          alert('住宿新增失敗，請確認後端已加入 hotels 支援');
          return;
        }

        hotels.value.push(item);
        hotelSearchQuery.value = '';
        hotelSelectedPlaceData.value = null;
        newHotel.value = { start_day: safeEnd < totalDays.value ? safeEnd + 1 : safeStart, end_day: safeEnd < totalDays.value ? safeEnd + 1 : safeEnd };
        clearHotelSearchDropdown();
        scheduleTripCacheSave();
        updateMapMarkers();
      } catch (err) {
        console.error('addHotel error:', err);
        alert('住宿新增失敗，請稍後再試');
      } finally {
        isAddingHotel.value = false;
      }
    };

    const removeHotel = async (id) => {
      if (isDeletingHotel.value) return;
      const idx = hotels.value.findIndex(h => String(h.id) === String(id));
      const item = idx >= 0 ? hotels.value[idx] : null;
      if (!item?.id) return;
      if (!confirm('確定刪除此住宿設定？')) return;

      isDeletingHotel.value = true;
      const backup = { ...item };
      hotels.value.splice(idx, 1);
      scheduleTripCacheSave();
      updateMapMarkers();

      try {
        const res = await postJSON({ action: 'del', type: 'hotels', id: item.id });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'delete hotel failed');
        }
      } catch (err) {
        hotels.value.splice(idx, 0, backup);
        scheduleTripCacheSave();
        updateMapMarkers();
        alert('住宿刪除失敗，已回復資料，請稍後再試');
      } finally {
        isDeletingHotel.value = false;
      }
    };

    const openEditHotelModal = (hotel) => {
      if (!hotel || !hotel.id) return;
      editHotelId.value = String(hotel.id);
      editHotel.value = {
        name: String(hotel.name || ''),
        start_day: hotel.start_day ? parseInt(hotel.start_day, 10) || 1 : 1,
        end_day: hotel.end_day ? parseInt(hotel.end_day, 10) || 1 : 1,
        address: String(hotel.address || '')
      };
      editHotelSearchQuery.value = '';
      editHotelSearchResults.value = [];
      editHotelIsSearching.value = false;
      editHotelSelectedPlaceData.value = null;
      showEditHotelModal.value = true;
    };

    const closeEditHotelModal = () => {
      if (isSavingHotel.value) return;
      showEditHotelModal.value = false;
      editHotelSearchQuery.value = '';
      editHotelSearchResults.value = [];
      editHotelIsSearching.value = false;
      editHotelSelectedPlaceData.value = null;
    };

    const saveEditHotel = async () => {
      if (isSavingHotel.value) return;
      if (!currentTrip.value?.id) return;

      const id = editHotelId.value;
      const idx = hotels.value.findIndex(h => String(h.id) === String(id));
      if (idx < 0) {
        showEditHotelModal.value = false;
        return;
      }

      const name = String(editHotel.value.name || '').trim();
      if (!name) return;

      const startDay = parseInt(editHotel.value.start_day, 10) || 1;
      const endDay = parseInt(editHotel.value.end_day, 10) || startDay;
      const safeStart = Math.min(startDay, endDay);
      const safeEnd = Math.max(startDay, endDay);

      if (hasHotelOverlap(safeStart, safeEnd, id)) {
        alert('住宿區間與既有住宿重疊，請調整 Day 起迄');
        return;
      }

      isSavingHotel.value = true;
      const backup = { ...hotels.value[idx] };
      const selectedPlace = editHotelSelectedPlaceData.value;
      const updatedData = {
        ...backup,
        name,
        start_day: safeStart,
        end_day: safeEnd,
        address: String(editHotel.value.address || '').trim(),
        trip_id: currentTrip.value.id
      };

      if (selectedPlace) {
        updatedData.place_id = selectedPlace.place_id || updatedData.place_id || '';
        if (selectedPlace.lat != null && selectedPlace.lng != null) {
          updatedData.lat = Number(selectedPlace.lat);
          updatedData.lng = Number(selectedPlace.lng);
        }
        if (!updatedData.address && selectedPlace.address) {
          updatedData.address = selectedPlace.address;
        }
      }

      const updated = normalizeHotelRecord(updatedData);

      hotels.value.splice(idx, 1, updated);
      scheduleTripCacheSave();
      updateMapMarkers();
      showEditHotelModal.value = false;
      editHotelSearchQuery.value = '';
      editHotelSearchResults.value = [];
      editHotelIsSearching.value = false;
      editHotelSelectedPlaceData.value = null;

      try {
        const res = await postJSON({ action: 'edit', type: 'hotels', data: updated });
        if (res && res.status === 'error') {
          throw new Error(res.message || 'edit hotel failed');
        }
      } catch (err) {
        hotels.value.splice(idx, 1, backup);
        scheduleTripCacheSave();
        updateMapMarkers();
        alert('住宿修改失敗，已回復資料，請稍後再試');
      } finally {
        isSavingHotel.value = false;
      }
    };

    const syncSharedWalletPayload = async (payload) => {
      const originTripId = String(currentTrip.value?.id || '');
      try {
        const res = await postJSON(payload, { queueOnFail: false });
        return res;
      } catch (err) {
        const message = String(err?.message || err || 'shared wallet sync failed');
        if (err?.code === 'API_REJECTED') {
          if (/unknown action|missing type|invalid type|unknown shared wallet action/i.test(message)) {
            enqueuePendingWrite(payload, err, originTripId, { retryDefinitive: true });
            return { status: 'queued', queued: true, message };
          }
          throw err;
        }
        if (!pendingSyncQueue.value.some(job => job.payload === payload)) {
          enqueuePendingWrite(payload, err, originTripId);
        }
        return { status: 'queued', queued: true, message };
      }
    };

    const saveCurrencySettings = async () => {
      if (isSavingCurrencySettings.value || !currentTrip.value?.id) return false;

      const currency = String(foreignCurrency.value || '').trim().toUpperCase();
      const rate = Number(foreignToTwdRate.value);
      if (!currency && (!foreignToTwdRate.value || foreignToTwdRate.value === 0)) {
        // 清空設定代表這趟旅程目前只使用台幣。
      } else if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0) {
        alert('請填寫有效的三碼外幣代碼與正數匯率。');
        return false;
      }

      const previous = {
        foreign_currency: currentTrip.value.foreign_currency || '',
        foreign_to_twd_rate: currentTrip.value.foreign_to_twd_rate || ''
      };
      const next = {
        foreign_currency: currency,
        foreign_to_twd_rate: currency ? rate : ''
      };
      const tripId = currentTrip.value.id;
      const tripIndex = trips.value.findIndex(item => String(item.id) === String(tripId));

      isSavingCurrencySettings.value = true;
      currentTrip.value = { ...currentTrip.value, ...next };
      if (tripIndex !== -1) trips.value[tripIndex] = { ...trips.value[tripIndex], ...next };
      scheduleTripCacheSave();
      saveTripsCache();

      try {
        const res = await postJSON({ action: 'edit', type: 'trips', data: { id: tripId, ...next } });
        if (res && res.status === 'error') throw new Error(res.message || 'currency settings update failed');
        return true;
      } catch (err) {
        currentTrip.value = { ...currentTrip.value, ...previous };
        if (tripIndex !== -1) trips.value[tripIndex] = { ...trips.value[tripIndex], ...previous };
        foreignCurrency.value = previous.foreign_currency;
        foreignToTwdRate.value = previous.foreign_to_twd_rate;
        scheduleTripCacheSave();
        saveTripsCache();
        alert('匯率設定儲存失敗，已恢復原本設定。');
        return false;
      } finally {
        isSavingCurrencySettings.value = false;
      }
    };

    const updateSharedWalletSetting = async (eventOrValue) => {
      if (isUpdatingSharedWalletSetting.value || !currentTrip.value?.id) return;
      const enabled = typeof eventOrValue === 'boolean'
        ? eventOrValue
        : Boolean(eventOrValue?.target?.checked);
      const tripId = currentTrip.value.id;
      const previous = currentTrip.value.shared_wallet_enabled;

      isUpdatingSharedWalletSetting.value = true;
      currentTrip.value = { ...currentTrip.value, shared_wallet_enabled: enabled };
      if (!enabled) moneyDisplayMode.value = 'personal';
      const tripIndex = trips.value.findIndex(item => String(item.id) === String(tripId));
      if (tripIndex !== -1) trips.value[tripIndex] = { ...trips.value[tripIndex], shared_wallet_enabled: enabled };
      scheduleTripCacheSave();
      saveTripsCache();

      try {
        const res = await syncSharedWalletPayload({
          action: 'shared_wallet_setting_update',
          tripId,
          enabled: enabled ? 'true' : 'false',
          data: { trip_id: tripId, enabled }
        });
        if (res && res.status === 'error') throw new Error(res.message || 'wallet setting update failed');
      } catch (err) {
        currentTrip.value = { ...currentTrip.value, shared_wallet_enabled: previous };
        if (tripIndex !== -1) trips.value[tripIndex] = { ...trips.value[tripIndex], shared_wallet_enabled: previous };
        scheduleTripCacheSave();
        saveTripsCache();
        alert('共同旅費錢包設定更新失敗，請稍後再試。');
      } finally {
        isUpdatingSharedWalletSetting.value = false;
      }
    };

    const addSharedWalletTransaction = async (type) => {
      if (isSavingSharedWallet.value || !currentTrip.value?.id || !sharedWalletEnabled.value) return;
      const isDeposit = type === 'deposit';
      const form = isDeposit ? newSharedWalletDeposit.value : newSharedWalletPayment.value;
      const amount = Number(form.amount || 0);
      const currency = normalizeCurrency(form.currency);
      const date = String(form.date || '');
      const person = normalizePersonName(form.person);
      const selectedPeople = normalizeSharedWalletPeople(form.persons);
      const title = String(form.title || '').trim();
      const category = categories.includes(form.category) ? form.category : '其他';
      const validPeople = people.value.map(item => normalizePersonName(item.name)).filter(Boolean);
      const validSelectedPeople = selectedPeople.filter(name => validPeople.includes(name));
      const transactionPerson = isDeposit
        ? person
        : validSelectedPeople.join(',');

      if (!validPersonalLedgerDate(date) || amount <= 0) return;
      if (!validateTransactionCurrency(currency)) return;
      if (isDeposit && (!person || !validPeople.includes(person))) return;
      if (!isDeposit && !title) return;
      const now = new Date().toISOString();
      const transaction = normalizeSharedWalletTransaction({
        id: generateId(),
        trip_id: currentTrip.value.id,
        type,
        date,
        title: isDeposit ? '存入' : title,
        person: transactionPerson,
        amount,
        currency,
        category: isDeposit ? '' : category,
        note: String(form.note || '').trim(),
        created_at: now,
        updated_at: now
      });
      const transactionPayload = isDeposit
        ? Object.fromEntries(Object.entries(transaction).filter(([key]) => key !== 'category'))
        : transaction;

      isSavingSharedWallet.value = true;
      sharedWalletTransactions.value.unshift(transaction);
      scheduleTripCacheSave();

      try {
        const res = await syncSharedWalletPayload({
          action: 'shared_wallet_add',
          tripId: currentTrip.value.id,
          data: transactionPayload
        });
        if (res && res.status === 'error') throw new Error(res.message || 'wallet transaction add failed');

        if (isDeposit) {
          newSharedWalletDeposit.value = { date: defaultRegistrationDate(), person, amount: '', currency: 'TWD', note: '' };
        } else {
          newSharedWalletPayment.value = { date: defaultRegistrationDate(), title: '', amount: '', currency: 'TWD', persons: [], category: '飲食', note: '' };
        }
      } catch (err) {
        const index = sharedWalletTransactions.value.findIndex(item => String(item.id) === String(transaction.id));
        if (index !== -1) sharedWalletTransactions.value.splice(index, 1);
        scheduleTripCacheSave();
        alert(isDeposit ? '存入紀錄新增失敗，請稍後再試。' : '公費支出新增失敗，請稍後再試。');
      } finally {
        isSavingSharedWallet.value = false;
      }
    };

    const addSharedWalletDeposit = () => addSharedWalletTransaction('deposit');
    const addSharedWalletPayment = () => addSharedWalletTransaction('payment');

    const openEditWalletModal = (item) => {
      if (!item?.id) return;
      editWalletId.value = String(item.id);
      editWallet.value = {
        type: item.type === 'deposit' ? 'deposit' : 'payment',
        date: String(item.date || '').slice(0, 10),
        title: String(item.title || ''),
        person: normalizePersonName(item.person),
        persons: normalizeSharedWalletPeople(item.person),
        amount: Number(item.amount) || 0,
        currency: normalizeCurrency(item.currency),
        category: categories.includes(item.category) ? item.category : '其他',
        note: String(item.note || '')
      };
      showEditWalletModal.value = true;
    };

    const closeEditWalletModal = () => {
      showEditWalletModal.value = false;
      editWalletId.value = '';
    };

    const saveEditWalletTransaction = async () => {
      if (isSavingSharedWallet.value || !currentTrip.value?.id) return;

      const index = sharedWalletTransactions.value.findIndex(item => String(item.id) === String(editWalletId.value));
      if (index < 0) return;

      const original = sharedWalletTransactions.value[index];
      const form = editWallet.value;
      const isDeposit = form.type === 'deposit';
      const amount = Number(form.amount || 0);
      const currency = normalizeCurrency(form.currency);
      const validPeople = people.value.map(item => normalizePersonName(item.name)).filter(Boolean);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || amount <= 0) return;
      if (!validateTransactionCurrency(currency)) return;
      if (isDeposit && !validPeople.includes(normalizePersonName(form.person))) return;
      if (!isDeposit && !String(form.title || '').trim()) return;

      const nextRecord = normalizeSharedWalletTransaction({
        ...original,
        type: form.type,
        date: form.date,
        title: isDeposit ? (String(form.title || '').trim() || '存入') : String(form.title).trim(),
        person: isDeposit
          ? normalizePersonName(form.person)
          : normalizeSharedWalletPeople(form.persons).filter(name => validPeople.includes(name)).join(','),
        amount,
        currency,
        category: isDeposit ? '' : (categories.includes(form.category) ? form.category : '其他'),
        note: String(form.note || '').trim(),
        updated_at: new Date().toISOString()
      });

      const backup = { ...original };
      isSavingSharedWallet.value = true;
      sharedWalletTransactions.value.splice(index, 1, nextRecord);
      scheduleTripCacheSave();

      try {
        const res = await syncSharedWalletPayload({
          action: 'shared_wallet_edit',
          tripId: currentTrip.value.id,
          id: nextRecord.id,
          data: { ...nextRecord, trip_id: currentTrip.value.id }
        });
        if (res && res.status === 'error') throw new Error(res.message || 'wallet transaction edit failed');
        closeEditWalletModal();
      } catch (err) {
        const revertIndex = sharedWalletTransactions.value.findIndex(item => String(item.id) === String(backup.id));
        if (revertIndex !== -1) sharedWalletTransactions.value.splice(revertIndex, 1, backup);
        scheduleTripCacheSave();
        alert('錢包紀錄修改失敗，請稍後再試。');
      } finally {
        isSavingSharedWallet.value = false;
      }
    };

    const removeSharedWalletTransaction = async (item) => {
      if (isSavingSharedWallet.value || !item?.id || !currentTrip.value?.id) return;
      if (!confirm(`確定刪除此筆${item.type === 'deposit' ? '存入' : '公費支出'}紀錄？`)) return;

      const index = sharedWalletTransactions.value.findIndex(record => String(record.id) === String(item.id));
      if (index < 0) return;
      const backup = { ...sharedWalletTransactions.value[index] };
      isSavingSharedWallet.value = true;
      sharedWalletTransactions.value.splice(index, 1);
      scheduleTripCacheSave();

      try {
        const res = await syncSharedWalletPayload({
          action: 'shared_wallet_delete',
          tripId: currentTrip.value.id,
          id: item.id,
          data: { id: item.id, trip_id: currentTrip.value.id }
        });
        if (res && res.status === 'error') throw new Error(res.message || 'wallet transaction delete failed');
      } catch (err) {
        sharedWalletTransactions.value.splice(index, 0, backup);
        scheduleTripCacheSave();
        alert('錢包紀錄刪除失敗，請稍後再試。');
      } finally {
        isSavingSharedWallet.value = false;
      }
    };

    const applyPersonalLedgerRollback = (rollback, originTripId) => {
      const tripId = String(originTripId || '');
      if (!tripId || !rollback) return;
      if (String(currentTrip.value?.id || '') === tripId) {
        personalLedgerManualEntries.value = applyManualEntryRollback(
          personalLedgerManualEntries.value,
          rollback
        );
        saveTripCache(tripId);
        return;
      }
      try {
        const key = cacheKey(tripId);
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const cached = JSON.parse(raw);
        cached.personalLedgerEntries = applyManualEntryRollback(cached.personalLedgerEntries, rollback);
        cached.ts = Date.now();
        localStorage.setItem(key, JSON.stringify(cached));
      } catch (_) {}
    };

    const rebasePersonalLedgerJobs = (originTripId, jobs, rejectedJobIds) => {
      const tripId = String(originTripId || '');
      if (!tripId) return { rollbacks: {} };
      if (String(currentTrip.value?.id || '') === tripId) {
        const result = rebaseManualEntryJobs(personalLedgerManualEntries.value, jobs, rejectedJobIds);
        personalLedgerManualEntries.value = result.entries;
        saveTripCache(tripId);
        return result;
      }
      try {
        const key = cacheKey(tripId);
        const raw = localStorage.getItem(key);
        if (!raw) return { rollbacks: {} };
        const cached = JSON.parse(raw);
        const result = rebaseManualEntryJobs(cached.personalLedgerEntries, jobs, rejectedJobIds);
        cached.personalLedgerEntries = result.entries;
        cached.ts = Date.now();
        localStorage.setItem(key, JSON.stringify(cached));
        return result;
      } catch (_) {
        return { rollbacks: {} };
      }
    };

    const validPersonalLedgerDate = (value) => {
      const text = String(value || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
      const parsed = new Date(`${text}T00:00:00Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
    };

    const buildManualLedgerPayload = (form, existing = {}) => ({
      id: String(existing.id || generateId()),
      trip_id: String(currentTrip.value?.id || ''),
      owner: selectedLedgerOwner.value,
      date: String(form.date || ''),
      title: String(form.title || '').trim(),
      amount: Number(form.amount || 0),
      currency: normalizeCurrency(form.currency),
      category: categories.includes(form.category) ? form.category : '其他',
      note: String(form.note || '').trim(),
      created_at: String(existing.created_at || new Date().toISOString()),
      updated_at: new Date().toISOString()
    });

    const validateManualLedgerPayload = (entry) => {
      const members = ledgerPeople.value.map(person => normalizePersonName(person.name)).filter(Boolean);
      if (!currentTrip.value?.id || !members.includes(entry.owner)) return false;
      if (!validPersonalLedgerDate(entry.date) || !entry.title || entry.amount <= 0) return false;
      return validateTransactionCurrency(entry.currency);
    };

    const addPersonalLedgerEntry = async () => {
      if (isSavingPersonalLedger.value) return;
      const entry = buildManualLedgerPayload(newPersonalLedgerEntry.value);
      if (!validateManualLedgerPayload(entry)) return;
      const originTripId = String(entry.trip_id || '');
      const rollback = { action: 'remove', id: entry.id };

      const normalized = normalizeManualEntry(entry);
      isSavingPersonalLedger.value = true;
      personalLedgerManualEntries.value.unshift(normalized);
      scheduleTripCacheSave();
      newPersonalLedgerEntry.value = createEmptyPersonalLedgerEntry();

      try {
        const res = await postJSON(
          { action: 'add', type: 'personal_ledger', data: entry },
          { rollback }
        );
        if (res?.status === 'error') throw new Error(res.message || 'personal ledger add failed');
      } catch (err) {
        applyPersonalLedgerRollback(rollback, originTripId);
        alert('記帳新增失敗，請稍後再試。');
      } finally {
        isSavingPersonalLedger.value = false;
      }
    };

    const openEditPersonalLedgerModal = (item) => {
      if (!item?.id || item.readOnly || item.source !== 'manual') return;
      editPersonalLedgerId.value = String(item.id);
      editPersonalLedgerEntry.value = {
        date: String(item.date || ''),
        title: String(item.title || ''),
        amount: Number(item.amount) || '',
        currency: normalizeCurrency(item.currency),
        category: categories.includes(item.category) ? item.category : '其他',
        note: String(item.note || '')
      };
      showEditPersonalLedgerModal.value = true;
    };

    const closeEditPersonalLedgerModal = () => {
      if (isSavingPersonalLedger.value) return;
      showEditPersonalLedgerModal.value = false;
      editPersonalLedgerId.value = '';
    };

    const savePersonalLedgerEntry = async () => {
      if (isSavingPersonalLedger.value || !editPersonalLedgerId.value) return;
      const index = personalLedgerManualEntries.value.findIndex(
        item => String(item.id) === String(editPersonalLedgerId.value)
      );
      if (index < 0) return;
      const backup = { ...personalLedgerManualEntries.value[index] };
      const entry = buildManualLedgerPayload(editPersonalLedgerEntry.value, backup);
      if (!validateManualLedgerPayload(entry)) return;
      const originTripId = String(entry.trip_id || '');
      const rollback = { action: 'replace', entry: backup };

      isSavingPersonalLedger.value = true;
      personalLedgerManualEntries.value.splice(index, 1, normalizeManualEntry(entry));
      scheduleTripCacheSave();
      try {
        const res = await postJSON(
          { action: 'edit', type: 'personal_ledger', id: entry.id, data: entry },
          { rollback }
        );
        if (res?.status === 'error') throw new Error(res.message || 'personal ledger edit failed');
        showEditPersonalLedgerModal.value = false;
        editPersonalLedgerId.value = '';
      } catch (err) {
        applyPersonalLedgerRollback(rollback, originTripId);
        alert('記帳修改失敗，請稍後再試。');
      } finally {
        isSavingPersonalLedger.value = false;
      }
    };

    const removePersonalLedgerEntry = async (item) => {
      if (isSavingPersonalLedger.value || !item?.id || item.readOnly || item.source !== 'manual') return;
      if (!confirm('確定刪除此筆記帳？')) return;
      const index = personalLedgerManualEntries.value.findIndex(record => String(record.id) === String(item.id));
      if (index < 0) return;
      const backup = { ...personalLedgerManualEntries.value[index] };
      const originTripId = String(backup.trip_id || currentTrip.value?.id || '');
      const rollback = { action: 'insert', entry: backup, index };
      isSavingPersonalLedger.value = true;
      personalLedgerManualEntries.value.splice(index, 1);
      scheduleTripCacheSave();
      try {
        const res = await postJSON(
          { action: 'del', type: 'personal_ledger', id: item.id },
          { rollback }
        );
        if (res?.status === 'error') throw new Error(res.message || 'personal ledger delete failed');
      } catch (err) {
        applyPersonalLedgerRollback(rollback, originTripId);
        alert('記帳刪除失敗，請稍後再試。');
      } finally {
        isSavingPersonalLedger.value = false;
      }
    };

    const addExpense = async () => {
      if (isAddingExpense.value) return;

      const title = String(newExpense.value.title || '').trim();
      const amount = Number(newExpense.value.amount || 0);
      const currency = normalizeCurrency(newExpense.value.currency);
      const payer = normalizePersonName(newExpense.value.payer);
      const date = String(newExpense.value.date || '');

      if (!title || amount <= 0 || !payer || !validPersonalLedgerDate(date)) return;
      if (!currentTrip.value?.id) return;
      if (!validateTransactionCurrency(currency)) return;
      const validPeople = people.value.map(person => normalizePersonName(person.name)).filter(Boolean);
      const involved = normalizeInvolved(newExpense.value.involved)
        .map(normalizePersonName)
        .filter(name => validPeople.includes(name));
      if (!validPeople.includes(payer) || !involved.length) return;

      isAddingExpense.value = true;

      const tripId = String(currentTrip.value.id);
      const draft = newExpense.value;
      const draftSnapshot = JSON.stringify(draft);
      const uid = generateId();
      const d = normalizeExpenseRecord({
        id: uid,
        ...newExpense.value,
        title,
        amount,
        currency,
        payer,
        date,
        involved,
        trip_id: currentTrip.value.id
      });

      // 前端先立即顯示，後端在背景慢慢寫入。
      expenses.value.unshift(d);
      scheduleTripCacheSave();

      try {
        const res = await postJSON({
          action: 'add',
          type: 'expenses',
          data: {
            ...d,
            involved: d.involved.join(',')
          }
        });

        if (res && res.status === 'error') {
          throw new Error(res.message || 'add expense failed');
        }
        if (String(currentTrip.value?.id || '') === tripId &&
          newExpense.value === draft && JSON.stringify(draft) === draftSnapshot) {
          newExpense.value = {
            date: defaultRegistrationDate(),
            title: '',
            amount: '',
            currency: 'TWD',
            payer: people.value[0]?.name || '',
            involved: people.value.map(p => p.name),
            category: '飲食'
          };
        }
      } catch (err) {
        console.error('addExpense sync failed:', err);

        if (String(currentTrip.value?.id || '') === tripId) {
          const idx = expenses.value.findIndex(x => String(x.id) === String(uid));
          if (idx !== -1) {
            expenses.value.splice(idx, 1);
            scheduleTripCacheSave();
          }
          alert(`分帳儲存失敗，已保留表單內容。${err?.message ? '\n原因：' + err.message : ''}`);
        }
      } finally {
        isAddingExpense.value = false;
      }
    };

    const openEditExpenseModal = (exp) => {
      if (!exp || !exp.id) return;

      editExpenseId.value = String(exp.id);
      editExpense.value = {
        date: normalizeExpenseRecord(exp).date,
        title: String(exp.title || ''),
        amount: Number(exp.amount) || '',
        currency: normalizeCurrency(exp.currency),
        payer: String(exp.payer || ''),
        involved: normalizeInvolved(exp.involved),
        category: exp.category || '飲食'
      };
      showEditExpenseModal.value = true;
    };

    const closeEditExpenseModal = () => {
      if (isSavingExpense.value) return;
      showEditExpenseModal.value = false;
    };

    const saveEditExpense = async () => {
      if (isSavingExpense.value) return;
      if (!currentTrip.value?.id) return;

      const id = editExpenseId.value;
      if (!id) return;

      const idx = expenses.value.findIndex(x => String(x.id) === String(id));
      if (idx < 0) {
        showEditExpenseModal.value = false;
        return;
      }

      const title = String(editExpense.value.title || '').trim();
      const amount = Number(editExpense.value.amount || 0);
      const currency = normalizeCurrency(editExpense.value.currency);
      const payer = normalizePersonName(editExpense.value.payer);
      const date = String(editExpense.value.date || '');
      if (!title || amount <= 0 || !payer || !validPersonalLedgerDate(date)) return;
      if (!validateTransactionCurrency(currency)) return;
      const validPeople = people.value.map(person => normalizePersonName(person.name)).filter(Boolean);
      const involved = normalizeInvolved(editExpense.value.involved)
        .map(normalizePersonName)
        .filter(name => validPeople.includes(name));
      if (!validPeople.includes(payer) || !involved.length) return;

      isSavingExpense.value = true;

      try {
        const updated = normalizeExpenseRecord({
          ...expenses.value[idx],
          ...editExpense.value,
          id,
          title,
          amount,
          currency,
          payer,
          date,
          involved,
          trip_id: currentTrip.value.id
        });

        const res = await postJSON({
          action: 'edit',
          type: 'expenses',
          data: {
            ...updated,
            involved: updated.involved.join(',')
          }
        });

        if (res && res.status === 'error') {
          console.error('edit expense failed:', res.message || res);
          alert('記帳修改失敗，請稍後再試');
          return;
        }

        expenses.value.splice(idx, 1, updated);
        scheduleTripCacheSave();
        showEditExpenseModal.value = false;
      } catch (err) {
        console.error('saveEditExpense error:', err);
        alert('記帳修改失敗，請稍後再試');
      } finally {
        isSavingExpense.value = false;
      }
    };

    const removeExpense = async (expenseRef) => {
      let idx = -1;
      if (typeof expenseRef === 'number') {
        idx = expenseRef;
      } else {
        idx = expenses.value.findIndex(item => String(item.id) === String(expenseRef));
      }
      const item = idx >= 0 ? expenses.value[idx] : null;
      if (!item?.id) return;
      if (!confirm('確定刪除此筆記帳？')) return;
      isSavingExpense.value = true;
      expenses.value.splice(idx, 1);
      try {
        await postJSON({ action:'del', type:'expenses', id: item.id });
      } finally {
        isSavingExpense.value = false;
      }
    };

    const addPerson = async () => {
      const name = newPerson.value.trim();
      if (!name) return;
      if (isSystemWalletPerson(name)) {
        alert('「公帳」是共同旅費錢包的系統名稱，請使用其他成員名稱。');
        return;
      }
      const uid = generateId();
      people.value.push({ id: uid, name, trip_id: currentTrip.value.id });
      if (!newExpense.value.involved.includes(name)) newExpense.value.involved.push(name);
      if (!newExpense.value.payer) newExpense.value.payer = name;
      if (!newSharedWalletDeposit.value.person) newSharedWalletDeposit.value.person = name;
      newPerson.value = '';
      await postJSON({ action:'add', type:'people', data: { id: uid, name, trip_id: currentTrip.value.id } });
    };

    const removePerson = async (idx) => {
      const item = people.value[idx];
      if (!item?.id || !confirm('確定移除此成員？')) return;
      people.value.splice(idx, 1);
      syncPersonSelections();
      await postJSON({ action:'del', type:'people', id: item.id });
    };

    const totalExpense = computed(() => normalExpenseRecords.value.reduce((s,i) => s + convertAmountToTwd(i, currentTrip.value), 0));
    const actualTripExpense = computed(() => totalExpense.value + (sharedWalletEnabled.value ? sharedWalletPaymentTotal.value : 0));

    const balanceSheet = computed(() => {
      if(!people.value.length) return [];
      const b = {};
      people.value.forEach(person => {
        const name = normalizePersonName(person.name);
        if (name) b[name] = 0;
      });

      normalExpenseRecords.value.forEach(expense => {
        const amount = convertAmountToTwd(expense, currentTrip.value);
        const payer = normalizePersonName(expense.payer);
        if (amount <= 0) return;

        const involved = normalizeInvolved(expense.involved).map(normalizePersonName);
        const targets = involved.length ? involved : Object.keys(b);
        const validTargets = targets.filter(name => b[name] !== undefined);

        if (b[payer] === undefined) return;
        b[payer] += amount;

        if(validTargets.length) {
          const share = amount / validTargets.length;
          validTargets.forEach(name => b[name] -= share);
        }
      });

      return Object.keys(b).map(n => ({name:n, balance:b[n]}));
    });

    // 把個人分帳的淨額換算成「誰轉多少給誰」，N 個人最多 N-1 筆。
    // 共同錢包的餘額語意是「存入 vs 使用」，不是互相欠款，因此不套用結算。
    const settlementPlan = computed(() => {
      return TravelExpenses.buildSettlementPlan(balanceSheet.value);
    });

    const categoryAnalysis = computed(() => {
      const stats = {};
      normalExpenseRecords.value.forEach(e => {
        const cat = e.category || '其他';
        stats[cat] = (stats[cat] || 0) + convertAmountToTwd(e, currentTrip.value);
      });
      if (sharedWalletEnabled.value) {
        sharedWalletPayments.value.forEach(item => {
          const cat = item.category || '其他';
          stats[cat] = (stats[cat] || 0) + convertAmountToTwd(item, currentTrip.value);
        });
      }
      return Object.entries(stats).map(([name, total]) => ({name, total})).sort((a,b) => b.total - a.total);
    });

    // 匯出所需的唯讀資料與輔助函式，交給 TravelExport 產生文字／HTML。
    const exportContext = () => ({
      trip: currentTrip.value,
      totalDays: totalDays.value,
      appVersion: APP_VERSION,
      isKoreaTrip: isKoreaTrip.value,
      dayLabel,
      dayDateYMD: day => dayLabel(day) ? dayDateYMD(day) : '',
      getDayOrderedItems,
      getHotelsForDay,
      getFlightsForDay: day => TravelFlights.timelineSlots(showFlightsTab.value ? flightCards.value : [], [], day).tail,
      getMapExportLinks
    });

    const buildItineraryText = () => TravelExport.buildItineraryText(exportContext());



    const downloadExport = (data, type, fileName) => {
      const url = URL.createObjectURL(new Blob([data], { type }));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 500);
    };

    const downloadBackupHtml = () => {
      const html = TravelExport.buildBackupHtml(exportContext());
      if (html) downloadExport(html, 'text/html;charset=utf-8', TravelExport.backupFileName(currentTrip.value?.name, APP_VERSION));
    };

    const downloadCalendarIcs = () => {
      const calendar = TravelExport.buildCalendarIcs(exportContext());
      if (!calendar) {
        alert('沒有可匯出的行事曆項目，請先確認旅程日期與行程。');
        return;
      }
      downloadExport(calendar, 'text/calendar;charset=utf-8', TravelExport.calendarFileName(currentTrip.value?.name));
    };

    // navigator.clipboard 只在安全內容（https 或 localhost）存在。
    // 用 http://<區網 IP>:8000 測試時它是 undefined，直接呼叫會丟 TypeError。
    // 線上是 https 沒問題，但測試環境會踩到，所以退回舊的 execCommand 作法。
    const copyTextToClipboard = async (text) => {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch (err) {
          console.warn('clipboard.writeText failed:', err);
        }
      }

      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const done = document.execCommand && document.execCommand('copy');
        ta.remove();
        return Boolean(done);
      } catch (err) {
        console.warn('execCommand copy failed:', err);
        return false;
      }
    };

    const refreshSyncDebugEntries = () => {
      syncDebugEntries.value = TravelSyncDebug.read();
    };

    const handleDebugTitleClick = () => {
      if (!TravelSyncDebug.isEnabled()) return;

      debugTitleClickCount += 1;
      if (debugTitleClickTimer) clearTimeout(debugTitleClickTimer);
      if (debugTitleClickCount >= 3) {
        debugTitleClickCount = 0;
        debugTitleClickTimer = null;
        refreshSyncDebugEntries();
        showSyncDebugModal.value = true;
        return;
      }
      debugTitleClickTimer = setTimeout(() => {
        debugTitleClickCount = 0;
        debugTitleClickTimer = null;
      }, 1200);
    };

    const closeSyncDebugModal = () => {
      showSyncDebugModal.value = false;
    };

    const copySyncDebugLog = async () => {
      const copied = await copyTextToClipboard(TravelSyncDebug.format(syncDebugEntries.value));
      alert(copied ? '同步紀錄已複製' : '複製失敗，請手動選取紀錄');
    };

    const clearSyncDebugLog = () => {
      TravelSyncDebug.clear();
      refreshSyncDebugEntries();
    };

    const formatSyncDebugEntry = (entry) => TravelSyncDebug.format([entry]);

    // 手機上「下載一個 HTML 檔」很尷尬 —— 存到哪、怎麼傳給旅伴都不直覺。
    // navigator.share 會叫出系統分享選單，可以直接丟進 LINE。
    // 桌面瀏覽器多半沒有這個 API，所以一定要保留剪貼簿路徑當退路。
    const canShareItinerary = () => typeof navigator !== 'undefined'
      && typeof navigator.share === 'function';

    const shareItinerary = async () => {
      const text = buildItineraryText();
      if (!text) return;

      if (canShareItinerary()) {
        try {
          await navigator.share({ title: currentTrip.value?.name || '旅遊行程', text });
          return;
        } catch (err) {
          // 使用者自己按取消會丟 AbortError，那不是錯誤，不要跳提示騷擾他
          if (err && err.name === 'AbortError') return;
          console.warn('shareItinerary failed:', err);
        }
      }

      alert(await copyTextToClipboard(text) ? '已複製到剪貼簿' : '複製失敗，請手動選取');
    };

    const exportItinerary = () => {
      const text = buildItineraryText();
      if (!text) return;
      copyTextToClipboard(text).then((done) => alert(done ? '已複製到剪貼簿' : '複製失敗，請手動選取'));
    };

    const canAutoRefreshMoney = () => (
      currentView.value === 'app' &&
      (currentTab.value === 'money' || currentTab.value === 'ledger') &&
      currentTrip.value?.id &&
      !document.hidden
    );

    const isFinanceWriting = () => (
      pendingMutationWrites > 0 || pendingSyncQueue.value.length > 0 ||
      isAddingExpense.value || isSavingExpense.value || isSavingSharedWallet.value ||
      isUpdatingSharedWalletSetting.value || isSavingPersonalLedger.value
    );

    const applyFinanceSnapshot = (data, tripId) => {
      const settings = data?.trip;
      const wallet = data?.sharedWalletTransactions ?? data?.shared_wallet_transactions;
      if (!settings || String(settings.id || '') !== String(tripId) ||
        !Array.isArray(data.expenses) || !Array.isArray(data.people) ||
        !Array.isArray(wallet) || !Array.isArray(data.personalLedgerEntries ?? [])) {
        throw new Error('invalid finance snapshot');
      }
      expenses.value = data.expenses.map(normalizeExpenseRecord);
      people.value = filterActualPeople(data.people);
      if (!people.value.length) people.value = [{ id: 'default', name: '我' }];
      sharedWalletTransactions.value = wallet.map(normalizeSharedWalletTransaction);
      personalLedgerManualEntries.value = (data.personalLedgerEntries ?? []).map(normalizeManualEntry);
      const financeFields = ['shared_wallet_enabled', 'foreign_currency', 'foreign_to_twd_rate'];
      const changedFields = Object.fromEntries(financeFields
        .filter(field => Object.prototype.hasOwnProperty.call(settings, field))
        .map(field => [field, settings[field]]));
      Object.assign(currentTrip.value, changedFields);
      syncPersonSelections();
      syncLedgerOwnerSelection();
      syncCurrencySettingsFromTrip();
      scheduleTripCacheSave();
    };

    const refreshMoneyData = async () => {
      const tripId = String(currentTrip.value?.id || '');
      const trip = currentTrip.value;
      if (isRefreshingMoney.value || !tripId) return false;
      if (!canAutoRefreshMoney()) return false;
      if (Date.now() - lastMoneyRefreshAt < MONEY_REFRESH_THROTTLE_MS) return false;
      if (isLoading.value || isFinanceWriting()) return false;

      isRefreshingMoney.value = true;
      const revision = mutationRevision;
      const fetchRevision = tripFetchRevision;
      const isCurrent = () => canAutoRefreshMoney() && currentTrip.value === trip && fetchRevision === tripFetchRevision &&
        revision === mutationRevision && !isLoading.value && !isFinanceWriting();
      try {
        const params = { type: financeReadType, tripId };
        let data = await apiGet(params);
        if (params.type === 'tripFinance' && data?.status === 'error' && data.message === 'invalid type') {
          financeReadType = 'tripData';
          if (!isCurrent()) return false;
          data = await apiGet({ ...params, type: financeReadType });
        }
        if (!isCurrent()) return false;
        if (!data || data.status === 'error') throw new Error(data?.message || 'finance refresh failed');
        applyFinanceSnapshot(data, tripId);
        lastMoneyRefreshAt = Date.now();
        return true;
      } catch (err) {
        console.error('refreshMoneyData failed:', err);
        return false;
      } finally {
        isRefreshingMoney.value = false;
      }
    };

    const stopMoneyAutoRefresh = () => {
      if (!moneyRefreshTimer) return;
      clearInterval(moneyRefreshTimer);
      moneyRefreshTimer = null;
    };

    const updateMoneyAutoRefresh = () => {
      stopMoneyAutoRefresh();
      if (!canAutoRefreshMoney()) return;
      moneyRefreshTimer = setInterval(refreshMoneyData, MONEY_REFRESH_INTERVAL_MS);
    };

    const stopSyncRetry = () => {
      if (!syncRetryTimer) return;
      clearInterval(syncRetryTimer);
      syncRetryTimer = null;
    };

    const startSyncRetry = () => {
      stopSyncRetry();
      syncRetryTimer = setInterval(() => {
        if (
          currentView.value === 'app' &&
          currentTrip.value?.id &&
          pendingSyncQueue.value.length &&
          !document.hidden
        ) {
          flushPendingQueue();
        }
      }, SYNC_RETRY_INTERVAL_MS);
    };

    const manualSync = async () => {
      if (!currentTrip.value?.id) return false;
      syncStatus.value = 'syncing';
      syncMessage.value = '';

      try {
        await mutationWriteChain;
        await flushPendingQueue({ force: true });
        await mutationWriteChain;

        const refreshed = await fetchData({
          force: true,
          silent: false
        });

        const hasPendingWrites = pendingSyncQueue.value.length > 0;
        if (hasPendingWrites) {
          syncStatus.value = 'error';
          syncMessage.value = pendingQueueFailureMessage(pendingSyncQueue.value);
          recordSyncDebug('cloud_refreshed_with_pending', pendingSyncQueue.value[0], {
            error: syncMessage.value,
            pendingJobs: pendingSyncQueue.value
          });
        } else if (refreshed) {
          syncStatus.value = 'synced';
          syncMessage.value = '已同步';
        }
        return Boolean(refreshed && !hasPendingWrites);
      } catch (err) {
        console.error('manualSync failed:', err);
        syncStatus.value = 'error';
        syncMessage.value = '同步失敗';
        return false;
      }
    };

    const switchTab = async (tab) => {
      if (tab === 'flights' && !showFlightsTab.value) tab = 'itinerary';
      currentTab.value = tab;
      if (tab === 'itinerary') {
        dayViewMode.value = 'list';
      }
      await nextTick();

      scheduleSortableInit();
      if (tab === 'money' || tab === 'ledger') {
        await refreshMoneyData();
      }
    };

    const syncStatusText = computed(() => {
      if (syncStatus.value === 'syncing' || isFlushingQueue.value) return '同步中...';
      if (syncStatus.value === 'error') return syncMessage.value || '同步失敗';
      if (pendingSyncQueue.value.length > 0) return `待同步 ${pendingSyncQueue.value.length} 筆`;
      return syncMessage.value || '已同步';
    });

    const syncStatusBadgeClass = computed(() => {
      if (syncStatus.value === 'syncing' || isFlushingQueue.value) return 'sync-badge-syncing';
      if (pendingSyncQueue.value.length > 0) return 'sync-badge-queued';
      if (syncStatus.value === 'error') return 'sync-badge-error';
      return 'sync-badge-synced';
    });

    watch([totalDays, isLoading], ([days, loading]) => {
      if (!loading && currentDay.value > days) currentDay.value = days;
    });

    watch(currentDay, () => {
      mapLocatorOpen.value = false;
      selectedMapPoint.value = null;
      if (getMapDisplayDay()) {
        mapDisplayFilter.value = `day-${currentDay.value || 1}`;
      }
      scheduleSortableInit();
      if (isDayMapView()) updateMapMarkers();
      scheduleTripWeatherLoad(250);
    });

    watch(currentTab, () => {
      scheduleSortableInit();
      updateMoneyAutoRefresh();
      saveLastView();
      if (isDayMapView()) {
        setTimeout(() => updateMapMarkers(), 80);
      } else if (currentTab.value === 'itinerary') {
        scheduleTripWeatherLoad(250);
      }
    });

    watch(sharedWalletEnabled, enabled => {
      if (!enabled) moneyDisplayMode.value = 'personal';
    });

    watch(dayViewMode, () => {
      scheduleSortableInit();
      if (isDayMapView()) {
        setTimeout(() => updateMapMarkers(), 80);
      } else {
        mapLocatorOpen.value = false;
        closeProbeSearchPanel();
      }
    });

    watch(currentView, () => {
      scheduleSortableInit();
      updateMoneyAutoRefresh();
    });
    watch(currentTrip, () => {
      if (cloneSourceTripId.value && !cloneSourceTrips.value.some(trip => String(trip.id || '') === String(cloneSourceTripId.value))) {
        cloneSourceTripId.value = '';
      }
    });
    watch([currentTrip, people], () => syncLedgerOwnerSelection(), { deep: true });
    watch([itinerary, expenses, sharedWalletTransactions, personalLedgerManualEntries, people, hotels], () => scheduleTripCacheSave(), { deep: true });
    watch(currentTrip, () => scheduleTripCacheSave(), { deep: true });
    watch(flights, () => scheduleTripCacheSave(), { deep: true });
    watch([flightCards, showFlightsTab], () => { if (mapInstance) updateMapMarkers(); });
    watch([() => currentTrip.value?.id, () => currentTrip.value?.city], () => updateFlightCountry());
    watch(trips, () => scheduleTripsCacheSave(), { deep: true });

    const handleAppResume = () => {
      refreshTodayKey();
      // iOS 主畫面書籤會保留上次畫面，回到前景時主動刷新日期/倒數。
      if (currentView.value === 'lobby') {
        fetchTrips();
      } else if (currentView.value === 'app') {
        if (pendingSyncQueue.value.length) flushPendingQueue();
        if (canAutoRefreshMoney()) refreshMoneyData();
        scheduleTripWeatherLoad(250);
        loadTripForecast().catch((err) => console.warn('loadTripForecast failed:', err));
      }
      updateMoneyAutoRefresh();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopMoneyAutoRefresh();
        return;
      }
      handleAppResume();
    };

    const handleOnline = async () => {
      await flushPendingQueue();
      if (!pendingSyncQueue.value.length && canAutoRefreshMoney()) {
        refreshMoneyData();
      }
    };

    onMounted(async () => {
      refreshTodayKey();
      const hasTripsCache = loadTripsCache();
      console.log('loadTripsCache =', hasTripsCache);
      window.addEventListener('online', handleOnline);
      window.addEventListener('focus', handleAppResume);
      window.addEventListener('pageshow', handleAppResume);
      document.addEventListener('visibilitychange', handleVisibilityChange);
      todayRefreshTimer = setInterval(refreshTodayKey, 60 * 1000);
      startSyncRetry();
      updateMoneyAutoRefresh();
      await fetchTrips();
      // 只有桌面版重開自動回到上次旅程；手機版刻意停在首頁（大廳），由使用者自己點旅程進去。
      if (isDesktopLayout()) await restoreLastView();
    });

    onBeforeUnmount(() => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleAppResume);
      window.removeEventListener('pageshow', handleAppResume);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (todayRefreshTimer) clearInterval(todayRefreshTimer);
      stopSyncRetry();
      stopMoneyAutoRefresh();
      if (mapBounceTimer) clearTimeout(mapBounceTimer);
      if (debugTitleClickTimer) clearTimeout(debugTitleClickTimer);
      modalPresentationTimers.forEach(timer => window.clearTimeout(timer));
      probeSearch.dispose();
    });

    return {
      APP_VERSION,
      flights, showFlightsTab, flightCountry, flightBackendReady, flightSchemaWarning,
      flightCards, flightSlots, isSavingFlight, showFlightModal, flightForm,
      flightError, flightPageError, focusedFlightId, openFlightModal, closeFlightModal,
      saveFlight, removeFlight, setFlightVisibility, focusFlight, openFlightAirport,
      renderIcon, getNavIcon, getTripIcon, getItineraryTypeIcon,
      currentView, currentTrip, trips, newTripName, newTripCity, showCreateTripModal,
      currentTab, dayViewMode, moneyDisplayMode, isLoading, isCreatingTrip, syncStatusText, syncStatusBadgeClass, manualSync,
      showSyncDebugModal, syncDebugEntries, handleDebugTitleClick, closeSyncDebugModal,
      isModalRendered, modalPresentationClass, modalMaskPresentationClass,
      copySyncDebugLog, clearSyncDebugLog, formatSyncDebugEntry,
      isAddingPlace, isAddingExpense, isSavingSharedWallet, isSavingPersonalLedger, isUpdatingSharedWalletSetting, isSavingExpense,
      isDeletingAlternative, isPromotingAlternative,
      currentDay, totalDays,
      people, ledgerPeople, itinerary, expenses, sharedWalletTransactions, personalLedgerManualEntries, hotels, alternatives, filteredItinerary, filteredAlternatives, currentDayHotels,
      newPlace, newTime, newPlaceType, newNote, newPerson, newExpense,
      walletEntryMode, newSharedWalletDeposit, newSharedWalletPayment,
      selectedLedgerOwner, newPersonalLedgerEntry, personalLedgerEntries,
      personalLedgerDerivedTotal, personalLedgerManualTotal, personalLedgerTotal, personalLedgerCategoryAnalysis,
      categories, itineraryTypes, currencyOptions, foreignCurrencyOptions,
      foreignCurrency, foreignToTwdRate, isSavingCurrencySettings,
      searchResults, translatedSearchHint, isSearching, isResolvingMapUrl, mapUrlResolveError, mapUrlProvider, isCoordinateMode, resolvedCoordName,
      isMapReady, mapLoadStatus, retryDayMap, mapDisplayFilter, showMapHotels, showMapAirports, showMapAlternatives, toggleMapHotels, toggleMapAirports, toggleMapAlternatives, mapLocatorOpen, selectedMapPoint, currentDayMapPoints,
      probeSearchOpen, probeQuery, probeResults, probeIsSearching, probePlace,
      tripWeather,
      newHotel, hotelSearchQuery, hotelSearchResults, hotelIsSearching, isAddingHotel, isDeletingHotel,
      showEditHotelModal, editHotel, editHotelSearchQuery, editHotelSearchResults, editHotelIsSearching, editHotelSelectedPlaceData, isSavingHotel,

      createTrip, openCreateTripModal, closeCreateTripModal, createTripFromModal, selectTrip, exitTrip, deleteTripTotally, fetchData,
      cloneSourceTripId, isCloningItinerary, cloneSourceTrips, cloneItineraryFromSelectedTrip,

      switchTab, switchDayViewMode, addNewDay, deleteDay, onDayClick, onDayDblClick, dayLabel,
      onItineraryTouchStart, onItineraryTouchEnd,
      tripCountdownDays, tripCountdownLabel,

      showDayModal, modalDay, dateInput, swapTargetDay, closeDayModal, applyDay1Date, swapWithDay,

      searchPlacesInput, useCoordinateInput, selectPlace, isNaverPlace,
      showAddPlaceModal, openAddPlaceModal, closeAddPlaceModal, desktopAddPlaceInputEl,
      showRouteModal, openRouteModal, closeRouteModal, routeModalEl,
      routeMode, routeModes: ROUTE_MODES,
      routeStartKey, routeGoalKey, routePointOptions,
      canOpenRoute, openRoute, routeMapLabel,
      addPlace, removePlace, openExternalMap, handleItineraryContentClick, linkifyMessage,
      getItineraryType, getItineraryTypeTone, getItineraryCategoryLabel, getItineraryIcon,
      getItineraryNote, getTransportSummary,
      hasMapCoordinates, itineraryListEl, alternativeListEl, formatTime,

      fitBoundsToTrip, applyMapDisplayFilter,
      toggleMapLocator, closeMapLocator, focusItineraryMapPoint, showAllCurrentDayMapPoints,
      toggleProbeSearch, clearProbeSearch, closeProbeSearchPanel,
      searchProbePlacesInput, selectProbePlace, searchProbeByQuery,
      searchHotelPlacesInput, selectHotelPlace, addHotel, removeHotel,
      searchEditHotelPlacesInput, selectEditHotelPlace, openEditHotelModal, closeEditHotelModal, saveEditHotel,
      hotelDayRangeLabel, openHotelMap,
      removeAlternative, promoteAlternativeToItinerary, moveItineraryToAlternative,

      toggleMoneyDisplayMode, updateSharedWalletSetting, saveCurrencySettings, addSharedWalletDeposit, addSharedWalletPayment, removeSharedWalletTransaction,
      toggleSharedWalletPaymentPerson, selectAllSharedWalletPaymentPeople, formatSharedWalletUsers,
      showEditWalletModal, editWallet, openEditWalletModal, closeEditWalletModal, saveEditWalletTransaction,
      toggleEditWalletPerson, selectAllEditWalletPeople,
      selectLedgerOwner, addPersonalLedgerEntry, removePersonalLedgerEntry,
      showEditPersonalLedgerModal, editPersonalLedgerEntry,
      openEditPersonalLedgerModal, closeEditPersonalLedgerModal, savePersonalLedgerEntry,
      addExpense, removeExpense, openEditExpenseModal, closeEditExpenseModal, saveEditExpense, addPerson, removePerson,
      totalExpense, actualTripExpense, balanceSheet, settlementPlan, categoryAnalysis, formatInvolved, getExpenseCategoryIcon, expenseDateLabel,
      expenseRecordDateLabel, walletRecordDateLabel,
      getTransactionCurrencyLabel, formatTransactionAmount, convertAmountToTwd,
      sharedWalletEnabled, sharedWalletRecords, visibleSharedWalletRecords, sharedWalletDeposits, sharedWalletPayments,
      sharedWalletDepositTotal, sharedWalletPaymentTotal, sharedWalletBalance, sharedWalletMemberBalances,
      filteredExpenses, filteredCategoryAnalysis,
      filteredDayExpenseAnalysis, filteredPayerExpenseAnalysis,

      exportItinerary, shareItinerary, downloadBackupHtml, downloadCalendarIcs, isKoreaTrip,
      tripForecast,

      showEditModal, editPlace,
      openEditModal, closeEditModal, saveEditPlace,
      showEditExpenseModal, editExpense,
      openEditExpenseModal, closeEditExpenseModal, saveEditExpense
    };
  }
}).mount('#app');
