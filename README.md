# Piano

Piano web de 88 teclas (La0 a Do8), pensado para tocar en el celular en horizontal.

- **Minimapa abajo**: muestra el teclado entero y un recuadro con la parte que estás viendo. Arrastrá el recuadro o tocá cualquier zona para saltar ahí.
- **Multitáctil** y glissando (deslizar el dedo sobre las teclas).
- **Zoom** de teclas (− / +), **pedal** de sustain, nombres de notas (Do, Re, Mi…), volumen.
- **Pantalla completa** con bloqueo en horizontal (Android/desktop). En iPhone: Compartir → "Agregar a inicio" y abrir desde el ícono.
- **Teclado de compu**: A S D F G H J K = blancas, W E T Y U O P = negras, Z/X cambian de octava, espacio = pedal.
- **🎮 Modo juego** con 11 canciones en 3 niveles (Fácil, Medio, Difícil):
  - **Aprender**: las notas te esperan hasta que tocás la tecla que brilla, y se evalúa cuánto la mantenés apretada (la duración de cada nota). Se puede ver con bloques que caen o en **pentagrama**.
  - **Desafío**: tocá cada nota justo cuando llega a la línea (Perfecto / Genial / Bien), con combos y multiplicador.
  - En **Difícil** se tocan las dos manos a la vez: acordes de 2 o más teclas (multitáctil), con la mano izquierda real de cada pieza o acordes de acompañamiento.
  - La vista pentagrama usa notación estándar: gran pentagrama (clave de Sol y de Fa), figuras, corcheas unidas con barra, puntillos, sostenidos y silencios. Mientras tocás, se ve qué figura es (negra, blanca, corchea…).
  - **📱📱 Dos manos**: dos dispositivos conectados con un código de 4 números; uno toca la mano derecha y el otro la izquierda (conexión WebRTC con PeerJS, necesita internet en los dos).
  - **Unirse con QR**: la sala muestra un código QR; escaneándolo con la cámara se abre la app ya conectada.
  - **📺 Modo tele**: abrí la app en la tele y tocá "Usar como tele" (o entrá con `?tv`). La tele muestra el juego y un QR; cada celular que lo escanea se vuelve un teclado (el primero mano derecha, el segundo izquierda) y suena por su cuenta: melodía, acierto y error.
  - **🥁 Fondo**: metrónomo (con cuenta de entrada y acento en el primer tiempo del compás) o base suave (bombo, platillito y colchón de acordes con la mano izquierda cuando nadie la toca). En modo tele suena en la tele; en dos dispositivos, en el de la mano derecha.
  - **🔊 Sonido de la tele**: apagado, festejos y fondo, o todo (también el eco de lo que tocan los celulares).
  - **Adivinar**: aparece una nota en el pentagrama y hay que tocar la tecla correcta (3 niveles, con sostenidos en el difícil).
  - Tempo ajustable (40% a 150%), 🎧 escuchar la canción antes, estrellas y récord por canción, rangos por estrellas totales.
- **Estilo princesa 👑 / normal 🌙**: cambia colores, tipografía, estrellitas y efectos.
- Funciona offline una vez cargado (service worker).

Sin build: es un sitio estático (`index.html`). Deploy en Vercel.

## Menú de juego
- Menú estilo arcade con música propia de fondo (compuesta para el juego y tocada con instrumentos reales), fondo animado y sonidos de verdad.
- **¿Quién juega?**: jugadores con animalito; estrellas y récords por jugador; si juegan varios, van por turnos.
- Categorías: Infantiles, **Clásicos de película** (música clásica de dominio público que usaron películas y dibujos: Grieg, Pachelbel, Mozart, Brahms, Bach…) y **Mis canciones**: cargá un archivo MIDI o **grabá la canción tocándola** (en pantalla, con el teclado de la compu o con un teclado MIDI por USB/Bluetooth), con metrónomo; después podés grabar la mano izquierda mientras suena la melodía, corregir notas (más aguda/grave, duración, borrar), elegir nombre y tapa.
- En la tele se maneja con los números del control (insignias amarillas; 0 = acción principal; volver = atrás).

## Créditos
- Dibujos 3D: [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) de Microsoft (MIT).
- Efectos de sonido: SFX Kit de Wyzowl vía `@fastmotion/sfx` (CC0).
- Tipografías: Fredoka (OFL) y Luckiest Guy (Apache 2.0), vía Fontsource.
- Música del menú: original, con muestras FluidR3 GM (CC BY 3.0) de [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts).
Sonido: muestras del *Salamander Grand Piano* de Alexander Holm (CC-BY 3.0), vía [Tone.js audio](https://github.com/Tonejs/audio).
