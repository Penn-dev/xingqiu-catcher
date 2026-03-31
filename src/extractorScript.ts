export const extractorScript = String.raw`(() => {
  const storageKey = '__zsxq_topic_list_urls__';
  const recorderFlag = '__zsxq_topic_list_recorder_installed__';

  function isTopicListUrl(value) {
    if (typeof value !== 'string' || !value.includes('api.zsxq.com')) {
      return false;
    }

    try {
      const url = new URL(value);
      return (
        /\/v2\/groups\/\d+\/topics$/i.test(url.pathname) &&
        url.searchParams.get('scope') === 'all' &&
        url.searchParams.has('count')
      );
    } catch {
      return false;
    }
  }

  function readStoredUrls() {
    try {
      const raw = sessionStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(isTopicListUrl) : [];
    } catch {
      return [];
    }
  }

  function storeUrls(urls) {
    const merged = Array.from(new Set([...readStoredUrls(), ...urls.filter(isTopicListUrl)]));
    sessionStorage.setItem(storageKey, JSON.stringify(merged));
    return merged;
  }

  function collectPerformanceUrls() {
    const names = performance
      .getEntries()
      .map((entry) => entry && typeof entry.name === 'string' ? entry.name : '')
      .filter(Boolean);

    return names.filter(isTopicListUrl);
  }

  function installRecorder() {
    if (window[recorderFlag]) {
      return;
    }

    window[recorderFlag] = true;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const target = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      if (isTopicListUrl(target)) {
        storeUrls([target]);
      }
      return originalFetch(...args);
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      if (isTopicListUrl(url)) {
        storeUrls([url]);
      }
      return originalOpen.call(this, method, url, ...rest);
    };
  }

  installRecorder();

  const uniqueListUrls = storeUrls(collectPerformanceUrls());

  if (uniqueListUrls.length === 0) {
    console.log('ZSXQ extractor has armed the recorder, but no topics?scope=all list URLs are available yet. Scroll a bit more, then run this script again.');
    return [];
  }

  const payload = JSON.stringify(uniqueListUrls, null, 2);

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(payload).catch(() => {});
  }

  console.log('ZSXQ topic list URLs extracted:', uniqueListUrls.length);
  console.log(payload);
  return uniqueListUrls;
})();`
