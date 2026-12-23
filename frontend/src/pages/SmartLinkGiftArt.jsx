// The box and lid have separate silhouettes so the contents can light up
// between them. All the artwork is inline and independent of project media.
export function WrappedGift() {
  return (
    <svg className="sl-present" viewBox="0 0 420 390" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="gift-front" x1="72" y1="182" x2="221" y2="348" gradientUnits="userSpaceOnUse">
          <stop stopColor="#96dbff" /><stop offset=".18" stopColor="#4f9aff" />
          <stop offset=".55" stopColor="#245cea" /><stop offset="1" stopColor="#1929a7" />
        </linearGradient>
        <linearGradient id="gift-side" x1="236" y1="219" x2="357" y2="308" gradientUnits="userSpaceOnUse">
          <stop stopColor="#172eaf" /><stop offset=".42" stopColor="#15117d" />
          <stop offset=".84" stopColor="#492cd1" /><stop offset="1" stopColor="#8766ff" />
        </linearGradient>
        <linearGradient id="gift-lid" x1="54" y1="143" x2="236" y2="218" gradientUnits="userSpaceOnUse">
          <stop stopColor="#b1e6ff" /><stop offset=".2" stopColor="#72b8ff" />
          <stop offset=".85" stopColor="#3565ff" /><stop offset="1" stopColor="#548fff" />
        </linearGradient>
        <linearGradient id="gift-top" x1="124" y1="98" x2="274" y2="188" gradientUnits="userSpaceOnUse">
          <stop stopColor="#adfaff" /><stop offset=".48" stopColor="#94bcff" />
          <stop offset="1" stopColor="#b095ff" />
        </linearGradient>
        <linearGradient id="gift-satin">
          <stop stopColor="#bba7ff" /><stop offset=".1" stopColor="#f2ecff" /><stop offset=".35" stopColor="#fff" />
          <stop offset=".78" stopColor="#ccaaff" /><stop offset=".97" stopColor="#9475f5" /><stop offset="1" stopColor="#f2dbff" />
        </linearGradient>
        <linearGradient id="gift-satin-side">
          <stop stopColor="#9070ef" /><stop offset=".3" stopColor="#6845de" /><stop offset=".8" stopColor="#c1a1ff" /><stop offset="1" stopColor="#f8daff" />
        </linearGradient>
        <linearGradient id="gift-knot" x2=".25" y2="1">
          <stop stopColor="#fff" /><stop offset=".4" stopColor="#f2ebff" /><stop offset=".82" stopColor="#ac8cff" /><stop offset="1" stopColor="#5935bd" />
        </linearGradient>
        <linearGradient id="gift-loop" x1=".75" y1="1" x2=".22" y2=".05">
          <stop stopColor="#6345de" /><stop offset=".23" stopColor="#b58cff" /><stop offset=".52" stopColor="#f6e4ff" />
          <stop offset=".78" stopColor="#fff" /><stop offset="1" stopColor="#bdc7ff" />
        </linearGradient>
        <linearGradient id="gift-fold" x2=".65" y2="1">
          <stop stopColor="#5536bc" /><stop offset=".5" stopColor="#9978f7" /><stop offset="1" stopColor="#fff4ff" />
        </linearGradient>
        <linearGradient id="gift-shadow" x2="0" y2="1">
          <stop stopColor="#090045" stopOpacity=".85" /><stop offset="1" stopColor="#150563" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="gift-shine">
          <stop stopColor="white" /><stop offset=".23" stopColor="#ddf8ff" stopOpacity=".96" />
          <stop offset=".55" stopColor="#71caff" stopOpacity=".48" /><stop offset="1" stopColor="#629aff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="sl-box-base" strokeLinejoin="round">
        <path d="M68 151 194 119 354 157 237 196Z" fill="#28238c" stroke="#b1c9ff" strokeWidth="5" />
        <path d="M68 151 237 196 236 348Q236 354 228 352L78 307Q72 305 72 298Z" fill="url(#gift-front)" />
        <path d="M237 196 354 157 350 297Q350 305 343 308L238 352Q234 354 232 353Z" fill="url(#gift-side)" />
        <path d="M69 171 73 299Q73 305 81 307L231 352M236 198 234 350" stroke="#beebff" strokeOpacity=".48" strokeWidth="2" />
        <path d="M133 181 177 190 178 337 135 324Z" fill="#111486" opacity=".34" />
        <path d="M130 166 173 179 174 336 133 324Z" fill="url(#gift-satin)" />
        <path d="M280 179 317 169 314 321 278 336Z" fill="url(#gift-satin-side)" />
        <path d="M69 175 236 214 354 174 353 208 236 243 70 210Z" fill="url(#gift-shadow)" />
      </g>
      <ellipse className="sl-box-glow" cx="213" cy="150" rx="230" ry="165" fill="url(#gift-shine)" />
      <g className="sl-box-lid" strokeLinejoin="round">
        <path d="M53 131 181 94 368 129 238 174Z" fill="url(#gift-top)" stroke="#c4eaff" strokeWidth="2" />
        <path d="M52 132Q52 130 57 131L237 171 237 222 58 179Q53 178 53 173Z" fill="url(#gift-lid)" />
        <path d="M237 171 365 128Q370 127 370 132L369 172Q369 177 364 178L237 222Z" fill="url(#gift-side)" />
        <path d="M54 132 237 172 368 129M237 172V221" stroke="#dbf9ff" strokeWidth="2.5" strokeOpacity=".62" />
        <path d="M104 116 141 105 315 144 279 158Z" fill="#d7d4ff" />
        <path d="M279 158 315 145 315 195 278 208Z" fill="url(#gift-satin-side)" />
        <path d="M119 145 246 105 287 113 166 156Z" fill="#fff7ff" />
        <path d="M119 145 166 155 167 206 120 195Z" fill="url(#gift-satin)" />
        <path d="M120 146 165 156" stroke="white" strokeWidth="2" />
        <path d="M97 118Q177 148 279 133L245 118 164 105Z" fill="#3e226a" opacity=".19" />
        <path d="M193 117Q148 113 116 139L121 127 104 126Q153 96 193 105ZM220 109Q259 100 307 127L286 131 289 142Q249 120 219 121Z" fill="url(#gift-knot)" />
        <g id="gift-bow">
          <path d="M207 112C180 64 130 20 104 48 85 65 73 93 93 109 116 127 170 116 207 112Z" fill="url(#gift-loop)" stroke="#f7f1ff" strokeOpacity=".62" />
          <path d="M197 111C159 84 113 66 96 87 77 115 146 122 197 111Z" fill="url(#gift-fold)" />
          <path d="M96 87Q118 61 192 108" stroke="#f3edff" strokeWidth="2" />
          <path d="M108 49C128 29 167 61 191 89" stroke="#fff" strokeOpacity=".82" strokeWidth="2.4" strokeLinecap="round" />
        </g>
        <use href="#gift-bow" transform="translate(410 -10) scale(-1 1.09)" />
        <path d="M182 100Q185 88 207 90 227 91 229 101L227 121Q223 130 201 127 182 126 181 118Z" fill="url(#gift-knot)" />
        <path d="M184 102Q188 89 217 94" stroke="white" strokeLinecap="round" strokeWidth="2" />
      </g>
    </svg>
  );
}

export function KeepsakeHeart() {
  return (
    <svg className="sl-heart" viewBox="0 0 240 208" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="wish-glass" x1=".16" y1=".05" x2=".68" y2="1">
          <stop stopColor="#99f6ff" /><stop offset=".31" stopColor="#5697ff" />
          <stop offset=".64" stopColor="#4932db" /><stop offset="1" stopColor="#df98ff" />
        </linearGradient>
        <radialGradient id="wish-light" cx=".71" cy=".26" r=".61">
          <stop stopColor="#ffe8ff" /><stop offset=".27" stopColor="#d887ff" stopOpacity=".84" /><stop offset="1" stopColor="#5358ff" stopOpacity="0" />
        </radialGradient>
        <path id="wish-shape" d="M120 188C110 187 24 124 24 69 24 14 87 2 120 44 153 2 216 14 216 69 216 124 130 187 120 188Z" />
      </defs>
      <use href="#wish-shape" fill="url(#wish-glass)" stroke="#fff" strokeWidth="2" strokeOpacity=".72" />
      <use href="#wish-shape" fill="url(#wish-light)" />
      <path d="M39 80C32 49 66 16 99 43 68 36 53 53 39 80ZM151 147Q198 104 201 65 210 102 151 147Z" fill="#fff" opacity=".65" />
      <path d="M154 66Q157 87 176 89 157 92 154 112 151 92 131 89 151 87 154 66Z" fill="#fff" />
    </svg>
  );
}
