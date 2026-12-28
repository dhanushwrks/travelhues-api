/**
 * Apps worth having before landing, per country. Each one was found in the
 * stores by its id on 2026-12-23, from the company or office that runs the
 * service. `android` is the package, `ios` the App Store number; an app that
 * is only on one of them is not offered on the other.
 */
export type LocalApp = { name: string; why: string; android?: string; ios?: number };

const grab = (why: string): LocalApp => ({ name: 'Grab', why, android: 'com.grabtaxi.passenger', ios: 647268330 });
const inDrive: LocalApp = { name: 'inDrive', why: 'Name your price for a ride', android: 'sinet.startup.inDriver', ios: 780125801 };
const translate = (language: string): LocalApp => ({ name: 'Google Translate', why: `Save ${language} for offline; the camera reads menus`, android: 'com.google.android.apps.translate', ios: 414706506 });
const whatsapp = (why: string): LocalApp => ({ name: 'WhatsApp', why, android: 'com.whatsapp', ios: 310633997 });
const digiYatra: LocalApp = { name: 'Digi Yatra', why: 'Walk through airport gates without showing papers', android: 'org.digiyatra.org', ios: 6479873321 };

const byCountry: Record<string, LocalApp[]> = {
  TH: [
    grab('Taxis with the price up front, and food'),
    { name: 'Bolt', why: 'A second ride app to compare prices', android: 'ee.mtakso.client', ios: 675033630 },
    { name: 'LINE', why: 'How hotels, drivers and tour desks chat', android: 'jp.naver.line.android', ios: 443904275 },
    translate('Thai'),
  ],
  ID: [
    { name: 'All Indonesia', why: 'The official, free arrival card', android: 'id.go.imigrasi.allindonesia', ios: 6749558272 },
    grab('Cars and scooters with the price up front, and food'),
    { name: 'Gojek', why: 'The local ride and food app', android: 'com.gojek.app', ios: 944875099 },
    translate('Indonesian'),
  ],
  MY: [
    { name: 'MyNIISe', why: 'The official arrival card from 1 January 2027', android: 'my.gov.onegovappstore.niise', ios: 6744350770 },
    grab('Taxis with the price up front, and food'),
    { name: "Touch 'n Go eWallet", why: 'The local wallet, for shops and transport', android: 'my.com.tngdigital.ewallet', ios: 1344696702 },
  ],
  VN: [
    grab('Cars and motorbikes with the price up front, and food'),
    { name: 'Green SM', why: 'Electric taxis in the big cities', android: 'com.gsm.customer', ios: 6446425595 },
    { name: 'Zalo', why: 'How hotels and tour desks chat', android: 'com.zing.zalo', ios: 579523206 },
    translate('Vietnamese'),
  ],
  JP: [
    { name: 'Welcome Suica Mobile', why: 'Tap in on trains, buses and at shops', ios: 6738336566 },
    { name: 'Japan Travel by NAVITIME', why: 'Train routes, fares and platforms', android: 'com.navitime.inbound.walk', ios: 686373726 },
    { name: 'GO', why: 'Call a taxi', android: 'com.dena.automotive.taxibell', ios: 1254341709 },
    { name: 'Safety tips', why: 'Earthquake and weather alerts in English', android: 'jp.co.rcsc.safetyTips.android', ios: 858357174 },
    translate('Japanese'),
  ],
  KR: [
    { name: 'NAVER Map', why: 'The local map, for walking, buses and trains', android: 'com.nhn.android.nmap', ios: 311867728 },
    { name: 'Kakao T', why: 'Call a taxi', android: 'com.kakao.taxi', ios: 981110422 },
    { name: 'Subway Korea', why: 'Subway routes and last trains', android: 'teamDoppelGanger.SmarterSubway', ios: 325924444 },
    { name: 'Papago', why: 'Translates Korean, from the camera too', android: 'com.naver.labs.translator', ios: 1147874819 },
  ],
  NP: [
    { name: 'Pathao', why: 'Bikes and cars in Kathmandu', android: 'com.pathao.user', ios: 1201700952 },
    inDrive,
    whatsapp('How hotels and trekking guides chat'),
  ],
  BT: [{ name: 'DrukRide', why: 'Taxis and bus seats', android: 'com.drukride.customer', ios: 1276150974 }, whatsapp('How your guide, driver and hotel chat')],
  MV: [
    { name: 'RTL Travel', why: 'Public ferries and buses, from the company that runs them', android: 'com.scsoft.maldivesrtl', ios: 1605778705 },
    { name: 'Avas', why: "Taxis in Male' and Hulhumale'", android: 'app.avas.rider', ios: 6478046635 },
    whatsapp('How guest houses and speedboats chat'),
  ],
  MU: [{ name: 'Yugo', why: 'Taxis and vans on the island', android: 'com.yugo.app', ios: 1410764129 }, whatsapp('How hosts, drivers and boat trips chat')],
  PH: [
    { name: 'eGovPH', why: "The government's own app, with the eTravel form", android: 'egov.app', ios: 6447682225 },
    grab('Taxis with the price up front, and food'),
    { name: 'JoyRide', why: 'Motorbike taxis, quick in Manila traffic', android: 'com.joyride.rider', ios: 1482083123 },
  ],
  KZ: [
    { name: 'Yandex Go', why: 'Taxis with the price up front', android: 'ru.yandex.taxi', ios: 472650686 },
    { name: '2GIS', why: 'City maps and buses, offline too', android: 'ru.dublgis.dgismobile', ios: 481627348 },
    translate('Russian and Kazakh'),
  ],
  FJ: [{ name: 'eTransport Fiji', why: 'The card for buses, topped up on your phone', android: 'fj.com.vodafone.etransport' }, whatsapp('How resorts and boat transfers chat')],
  HK: [
    { name: 'MTR Mobile', why: 'The metro: routes, exits and last trains', android: 'com.mtr.mtrmobile', ios: 369295276 },
    { name: 'Octopus', why: 'Pay for the metro, buses and shops', android: 'com.octopuscards.nfc_reader', ios: 1114430602 },
    { name: 'Citymapper', why: 'Metro, buses, trams and ferries together', android: 'com.citymapper.app.release', ios: 469463298 },
  ],
  MO: [{ name: 'Bus Traveling System', why: "Live buses, from Macao's transport office", android: 'mo.gov.dsat.bis', ios: 1122920020 }, translate('Chinese')],
  // Alipay and WeChat are not in the stores in India (looked up on 2026-12-28), so they are not offered here.
  CN: [
    { name: 'AMap Global', why: 'The map that works there; Google Maps does not', android: 'com.autonavi.minimap', ios: 461703208 },
    { name: 'DiDi China', why: 'Taxis, in English', android: 'com.sdu.didi.psnger', ios: 554499054 },
    { name: 'Trip.com', why: 'Train tickets in English, with your passport', android: 'ctrip.english', ios: 681752345 },
    translate('Chinese'),
  ],
  GE: [{ name: 'Bolt', why: 'Taxis with the price up front', android: 'ee.mtakso.client', ios: 675033630 }, { name: 'Yandex Go', why: 'A second ride app to compare prices', android: 'ru.yandex.taxi', ios: 472650686 }, whatsapp('How guest houses and drivers chat'), translate('Georgian')],
  AM: [{ name: 'Yandex Go', why: 'Taxis with the price up front', android: 'ru.yandex.taxi', ios: 472650686 }, { name: 'gg', why: 'The local taxi app, also between towns', android: 'am.ggtaxi.main', ios: 852874923 }, translate('Armenian')],
  AZ: [{ name: 'Bolt', why: 'Taxis with the price up front', android: 'ee.mtakso.client', ios: 675033630 }, { name: 'Uber', why: 'A second ride app in Baku', android: 'com.ubercab', ios: 368677368 }, whatsapp('How hotels and tour desks chat'), translate('Azerbaijani')],
  LK: [{ name: 'PickMe', why: 'Tuk-tuks and taxis with the price up front', android: 'com.pickme.passenger', ios: 1000163961 }, { name: 'Uber', why: 'A second ride app in the bigger cities', android: 'com.ubercab', ios: 368677368 }, whatsapp('How drivers and guest houses chat'), translate('Sinhala and Tamil')],
  IN: [digiYatra, { name: 'IRCTC Rail Connect', why: 'Train tickets and live status', android: 'cris.org.in.prs.ima', ios: 1386197253 }, { name: 'Uber', why: 'Rides in the cities', android: 'com.ubercab', ios: 368677368 }],
};

/** Places inside a country where other apps help. */
const byPlace: Record<string, LocalApp[]> = {
  Kerala: [digiYatra, { name: 'Kerala Savaari', why: 'Autos and cabs, set up with the state government', android: 'in.mobility.keralasavaariconsumer', ios: 6741205754 }, ...byCountry.IN.slice(1)],
  Andaman: [digiYatra, whatsapp('How hotels, dive shops and cab drivers chat')],
};

export const localApps = (destination: string, country: string): LocalApp[] => byPlace[destination] ?? byCountry[country] ?? [];

/** Every app we know, for the test that checks their ids. */
export const allLocalApps = Object.entries({ ...byCountry, ...byPlace });
