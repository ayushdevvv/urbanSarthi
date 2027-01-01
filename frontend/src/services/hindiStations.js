// Hindi names of metro stations, so that "चारबाग से हज़रतगंज मेट्रो" finds its stations.
const NAMES = {
  'अमौसी': 'Amausi', 'लखनऊ एयरपोर्ट': 'CCS International Airport', 'लखनऊ हवाई अड्डा': 'CCS International Airport', 'ट्रांसपोर्ट नगर': 'Transport Nagar', 'कृष्णा नगर': 'Krishna Nagar (Lucknow)', 'सिंगार नगर': 'Singar Nagar', 'आलमबाग': 'Alambagh', 'आलमबाग बस स्टेशन': 'Alambagh Bus Station', 'मवैया': 'Mawaiya', 'दुर्गापुरी': 'Durgapuri', 'चारबाग': 'Charbagh', 'चारबाग रेलवे स्टेशन': 'Charbagh', 'हुसैनगंज': 'Hussainganj', 'सचिवालय': 'Sachivalaya', 'हज़रतगंज': 'Hazratganj', 'केडी सिंह बाबू स्टेडियम': 'KD Singh Babu Stadium', 'विश्वविद्यालय': 'Vishwavidyalaya (Lucknow)', 'लखनऊ विश्वविद्यालय': 'Vishwavidyalaya (Lucknow)', 'आईटी कॉलेज': 'IT College', 'बादशाह नगर': 'Badshah Nagar', 'लेखराज मार्केट': 'Lekhraj Market', 'भूतनाथ मार्केट': 'Bhootnath Market', 'इंदिरा नगर': 'Indira Nagar', 'मुंशी पुलिया': 'Munshi Pulia', 'मुंशीपुलिया': 'Munshi Pulia',
  'राजीव चौक': 'Rajiv Chowk', 'अक्षरधाम': 'Akshardham', 'कश्मीरी गेट': 'Kashmere Gate', 'नई दिल्ली': 'New Delhi', 'हौज़ ख़ास': 'Hauz Khas', 'साकेत': 'Saket', 'आनंद विहार': 'Anand Vihar', 'चांदनी चौक': 'Chandni Chowk', 'केंद्रीय सचिवालय': 'Central Secretariat', 'द्वारका': 'Dwarka', 'वैशाली': 'Vaishali', 'रोहिणी': 'Rohini',
};
/** Without the dot that people often leave out (ज़/ज). */
const fold = (text) => text.normalize('NFD').replace(/\u093c/g, '').normalize('NFC').replace(/\s+/g, ' ').trim();
const BY_NAME = new Map(Object.entries(NAMES).map(([hindi, english]) => [fold(hindi), english]));
export const hindiNameOf = (english) => Object.keys(NAMES).find((hindi) => NAMES[hindi] === english) || english;

/** "चारबाग से हज़रतगंज मेट्रो" -> ['Charbagh', 'Hazratganj'], or null when it names no two stations we know. */
export function hindiMetroTrip(question) {
  const text = fold(question).replace(/[?।,.!]/g, ' ').replace(/मेट्रो से/g, ' ').replace(/\s+/g, ' ');
  const found = [];
  let rest = ` ${text} `;
  [...BY_NAME.keys()].sort((a, b) => b.length - a.length).forEach((name) => {
    const at = rest.indexOf(` ${name} `);
    if (at >= 0) { found.push([at, BY_NAME.get(name)]); rest = `${rest.slice(0, at + 1)}${'_'.repeat(name.length)}${rest.slice(at + 1 + name.length)}`; }
  });
  return found.length === 2 ? found.sort((a, b) => a[0] - b[0]).map(([, station]) => station) : null;
}
