// Browser-tab titles and the authority breadcrumbs, in English and Hindi.
const PAGES = {
  '/': ['UrbanSaarthi: traffic and clean-air help for Indian cities', 'UrbanSaarthi: भारतीय शहरों के लिए यातायात और साफ़ हवा'],
  '/citizen': ['Route planner', 'रास्ता खोजें'],
  '/citizen/air-quality': ['Air quality', 'वायु गुणवत्ता'],
  '/citizen/traffic': ['Traffic near you', 'आपके पास का यातायात'],
  '/citizen/transit': ['Metro and bus', 'मेट्रो और बस'],
  '/citizen/trips': ['My trips', 'मेरी यात्राएँ'],
  '/authority/login': ['Authority sign-in', 'प्राधिकरण साइन-इन'],
  '/authority/control': ['Overview', 'सारांश'],
  '/authority/traffic-lab': ['Traffic Lab', 'ट्रैफ़िक लैब'],
  '/authority/traffic-agent': ['Traffic Agent', 'ट्रैफ़िक एजेंट'],
  '/authority/traffic-simulation': ['Traffic Simulation', 'यातायात सिमुलेशन'],
  '/authority/signal-plans': ['Signal Plans', 'सिग्नल योजनाएँ'],
  '/authority/aqi-forecast': ['Air Quality', 'वायु गुणवत्ता'],
  '/authority/carbon': ['CO₂ Emissions', 'CO₂ उत्सर्जन'],
  '/authority/iot': ['Sensor Network', 'सेंसर नेटवर्क'],
  '/authority/iot-advanced': ['Sensor setup', 'सेंसर सेटअप'],
  '/authority/pollution-heatmap': ['Pollution Heatmap', 'प्रदूषण हीटमैप'],
  '/authority/alerts': ['Alerts and reports', 'चेतावनियाँ और शिकायतें'],
  '/authority/settings': ['Settings', 'सेटिंग्स'],
};
export function pageName(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return (PAGES[clean] || (clean.startsWith('/authority/iot/') ? PAGES['/authority/iot'] : null) || ['Page not found', 'पेज नहीं मिला']);
}
export function titleFor(pathname, language = 'EN') {
  const name = pageName(pathname)[language === 'HI' ? 1 : 0];
  return pathname === '/' ? name : `${name} | UrbanSaarthi`;
}
