# PACE LAB

Web app locale e installabile (PWA) per stimare i tempi di corsa da 400 m a 10 km a partire da gare, test e sedute di ripetute.

## Novita' della versione migliorata
- **Motore previsionale ibrido (`model.js` v4.0)**: fusione adattiva tra Critical Speed + D' e Riegel personale calibrata sulla distanza target, reattivita' migliorata sulla forma recente, modulazione della temperatura in base alla distanza, fascia di incertezza legata anche alle condizioni e garanzia di monotonia dei tempi al crescere della distanza.
- **Nuove icone dell'app**: `icon-192.png` e `icon-512.png` ridisegnate con grafica di progressione e cronometraggio.
- **Filtro rapido in Storico**: filtra facilmente tra Tutte, Gare/test e Ripetute, oltre a visualizzare il mix tra i modelli in Previsione.

## Contenuto della cartella
- `index.html` — struttura, CSP stretta senza inline script, icone e interfaccia
- `error-handler.js` — intercettazione errori globali lato client
- `styles.css` — stile responsive (tema chiaro/scuro automatico e margine inferiore per mobile/tastiera)
- `model.js` — motore matematico (CS + D', Riegel personale, pesatura distanza-sensibile, backtest normalizzato, piani gara, ripetute e sedute consigliate)
- `app.js` — gestione form, storico, record personali, progressi, sedute consigliate e backup JSON
- `sw.js`, `manifest.json`, `icon-192.png`, `icon-512.png` — supporto installazione PWA e uso offline

## Avvio
Apri la cartella tramite un server HTTP locale (ad esempio `python3 -m http.server` oppure l'estensione Live Server in VS Code) per attivare anche il Service Worker e il salvataggio offline.
