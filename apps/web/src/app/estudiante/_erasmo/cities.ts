import { words } from "./language";

/**
 * Cities students go to, with the names they answer to: first the one Erasmo
 * writes, then those of other languages. General knowledge, not data of a
 * centre: it only serves to tell a city that is none of the student's.
 */
const CITIES = `
Bolonia Bologna|Milán Milano Milan|Turín Torino|Roma Rome|Florencia Firenze Florence
Venecia Venezia Venice|Nápoles Napoli Naples|Padua Padova|Génova Genoa|Siena|Pisa|Parma
Pavía|Perugia|Palermo|Catania|Cagliari|Trento|Trieste|Verona|Bari|Módena|Ferrara|Salerno
Mesina Messina|Lecce|Bérgamo|Brescia|Ancona|Udine|Sassari
Lisboa Lisbon|Oporto Porto|Coímbra Coimbra|Braga|Aveiro|Évora|Faro|Leiria|Covilhã|Braganza Bragança
Varsovia Warszawa Warsaw|Cracovia Kraków Krakow|Breslavia Wrocław Wroclaw|Łódź Lodz|Lublin
Poznan Poznań|Gdansk Gdańsk|Gdynia|Katowice|Gliwice|Szczecin|Toruń|Rzeszów|Białystok|Opole
Praga Praha Prague|Brno|Olomouc|Ostrava|Pilsen Plzeň|Liberec|Zlín
Bratislava|Košice|Žilina|Budapest|Szeged|Debrecen|Pécs|Miskolc
Viena Wien Vienna|Graz|Linz|Salzburgo Salzburg|Innsbruck|Klagenfurt|Leoben
Múnich München Munich|Berlín Berlin|Hamburgo Hamburg|Colonia Köln Cologne|Dresde Dresden
Aquisgrán Aachen|Leipzig|Stuttgart|Fráncfort Frankfurt|Heidelberg|Friburgo Freiburg
Karlsruhe|Darmstadt|Hannover Hanover|Bremen|Kiel|Rostock|Jena|Weimar|Chemnitz|Magdeburgo Magdeburg
Tubinga Tübingen|Maguncia Mainz|Mannheim|Núremberg Nürnberg Nuremberg|Erlangen|Ratisbona Regensburg
Wurzburgo Würzburg|Bamberg|Passau|Augsburgo Augsburg|Ulm|Constanza Konstanz|Bonn|Düsseldorf
Dortmund|Bochum|Essen|Duisburgo Duisburg|Wuppertal|Siegen|Paderborn|Bielefeld|Münster|Osnabrück
Oldenburg|Gotinga Göttingen|Kassel|Marburgo Marburg|Giessen|Brunswick Braunschweig|Potsdam
Cottbus|Halle|Greifswald|Saarbrücken|Tréveris Trier|Kaiserslautern|Ilmenau|Flensburgo Flensburg
París Paris|Lyon Lion|Marsella Marseille|Burdeos Bordeaux|Estrasburgo Strasbourg|Toulouse Tolosa
Lille|Nantes|Rennes|Grenoble|Montpellier|Niza Nice|Angers|Tours|Poitiers|Dijon|Besançon|Nancy|Metz
Reims|Caen|Rouen Ruan|Brest|Clermont|Limoges|Orleans|Amiens|Toulon|Aviñón Avignon|Perpiñán Perpignan
Bruselas Brussel Bruxelles Brussels|Amberes Antwerpen Antwerp|Gante Gent Ghent|Lovaina Leuven Louvain
Lieja Liège|Brujas Brugge Bruges|Namur|Hasselt|Mons
Ámsterdam Amsterdam|Róterdam Rotterdam|Utrecht|Leiden|Delft|Eindhoven|Groninga Groningen|Maastricht
Nimega Nijmegen|Tilburg|Enschede|Twente|Wageningen|Haya Hague|Breda|Luxemburgo Luxembourg
Estocolmo Stockholm|Upsala Uppsala|Lund|Malmö|Gotemburgo Göteborg Gothenburg|Linköping|Umeå|Örebro|Växjö
Copenhague København Copenhagen|Aarhus|Odense|Aalborg|Oslo|Bergen|Trondheim|Stavanger|Tromsø
Helsinki|Espoo|Tampere|Turku|Oulu|Jyväskylä|Vaasa|Reikiavik Reykjavik
Tallin Tallinn|Tartu|Riga|Vilna Vilnius|Kaunas
Atenas Athens Athina|Salónica Thessaloniki|Patras|Heraklion|Ioannina|Nicosia|Malta
Bucarest București Bucharest|Cluj|Timisoara Timișoara|Iasi Iași|Brasov Brașov|Sibiu|Craiova
Sofía Sofia|Plovdiv|Varna|Ruse|Zagreb|Split|Rijeka|Osijek|Zadar|Liubliana Ljubljana|Maribor
Belgrado Beograd Belgrade|Sarajevo|Skopje|Tirana|Podgorica
Estambul Istanbul|Ankara|Esmirna Izmir|Antalya
Zúrich Zurich|Ginebra Genève Geneva|Basilea Basel|Berna Bern|Lausana Lausanne|Lugano
Dublín Dublin|Cork|Galway|Limerick|Maynooth|Belfast
Londres London|Edimburgo Edinburgh|Glasgow|Manchester|Leeds|Bristol|Oxford|Cambridge|Sheffield
Nottingham|Birmingham|Liverpool|Cardiff|Exeter|Leicester|Southampton|Newcastle|Warwick|Aberdeen
Madrid|Barcelona|Valencia|Sevilla|Granada|Málaga|Bilbao|Zaragoza|Palma|Salamanca|Murcia|Alicante|Santiago
Tokio Tokyo|Seúl Seoul|Shanghái Shanghai|Pekín Beijing|Toronto|Montreal|Boston|Chicago|México|Bogotá|Lima
`
  .trim()
  .split(/[|\n]/)
  .map((line) => {
    const all = line.trim().split(" ");
    return { name: all[0] ?? "", names: new Set(all.flatMap(words)) };
  });

/** Everyday Spanish words that are also a city. */
const NOT_ALONE = new Set(
  "nice tours essen split ruse lima halle lion".split(" "),
);

const has = (city: { names: Set<string> }, own: ReadonlySet<string>) =>
  [...city.names].some((name) => own.has(name));

/** The other names of the cities in some names: «bologna» for «Bolonia». */
export function cityNames(names: readonly string[]): string[] {
  const own = new Set(names.flatMap(words));
  return CITIES.filter((c) => has(c, own)).flatMap((c) => [...c.names]);
}

/** A city by its exact name, among those this file knows. */
export const cityOf = (word: string): string | undefined =>
  NOT_ALONE.has(word) ? undefined : CITIES.find((c) => c.names.has(word))?.name;
