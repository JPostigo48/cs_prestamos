/** Inventario de prueba v0.2.7; códigos literales, no etiquetas físicas certificadas. */
export const INVENTORY = [
  { category: 'Electrónicos', name: 'Laptop Lenovo ThinkPad T14', description: 'Core i7, 16 GB de RAM y SSD de 512 GB.', codes: ['EPCC-EL-001', 'EPCC-EL-002', 'EPCC-EL-003'], parts: ['Cargador original de 65 W'] },
  { category: 'Electrónicos', name: 'Tablet Apple iPad Air (5ta Gen.)', description: 'Pantalla de 10.9 pulgadas, 64 GB, gris espacial.', codes: ['EPCC-EL-004', 'EPCC-EL-005'], parts: ['Apple Pencil', 'Funda protectora'] },
  { category: 'Electrónicos', name: 'Arduino Uno R3 Starter Kit', description: 'Kit de desarrollo y prototipado electrónico.', codes: ['EPCC-EL-006', 'EPCC-EL-007', 'EPCC-EL-008'], parts: ['Placa Arduino', 'Protoboard', 'Conjunto de cables jumper', 'Conjunto de LEDs', 'Conjunto de resistencias'] },
  { category: 'Electrónicos', name: 'Raspberry Pi 4 Model B (8 GB)', description: 'Computadora de placa única para proyectos de computación.', codes: ['EPCC-EL-009', 'EPCC-EL-010', 'EPCC-EL-011'], parts: ['Carcasa con ventilador', 'Memoria microSD de 32 GB', 'Fuente USB-C'] },
  { category: 'Electrónicos', name: 'NVIDIA Jetson Nano (4 GB)', description: 'Módulo de desarrollo para IA y visión artificial.', codes: ['EPCC-EL-012'], parts: ['Fuente de alimentación', 'Disipador'] },
  { category: 'Electrónicos', name: 'Switch Cisco Catalyst 2960', description: 'Switch administrable de 24 puertos Fast Ethernet.', codes: ['EPCC-EL-013'], parts: ['Cable de alimentación'] },
  { category: 'Electrónicos', name: 'Tableta gráfica Wacom Intuos S', description: 'Tableta digitalizadora negra.', codes: ['EPCC-EL-014', 'EPCC-EL-015'], parts: ['Lápiz óptico', 'Cable USB', 'Conjunto de puntas de repuesto'] },
  { category: 'Electrónicos', name: 'Adaptador multipuerto Ugreen USB-C', description: 'Hub USB-C con conexiones HDMI, USB y lector SD.', codes: ['EPCC-EL-016', 'EPCC-EL-017'], parts: [] },
  { category: 'Electrónicos', name: 'Audífonos Sony WH-CH720N', description: 'Audífonos inalámbricos negros con cancelación de ruido.', codes: ['EPCC-EL-018', 'EPCC-EL-019'], parts: ['Cable de audio'] },
  { category: 'Electrónicos', name: 'Teclado mecánico Keychron K2', description: 'Teclado compacto inalámbrico con conexión USB-C.', codes: ['EPCC-EL-020', 'EPCC-EL-021'], parts: ['Cable USB-C'] },
  { category: 'Electrónicos', name: 'Visor Meta Quest 3 (128 GB)', description: 'Visor de realidad virtual de color blanco.', codes: ['EPCC-EL-022'], parts: ['Mando izquierdo', 'Mando derecho', 'Cargador', 'Cable de datos'] },
  { category: 'Electrónicos', name: 'Nintendo Switch OLED', description: 'Consola de videojuegos.', codes: ['EPCC-EL-023'], parts: ['Dock', 'Joy-Con izquierdo', 'Joy-Con derecho', 'Cargador', 'Cable HDMI'] },
  { category: 'Electrónicos', name: 'Micrófono Blue Yeti USB', description: 'Micrófono de condensador negro para escritorio.', codes: ['EPCC-EL-024'], parts: ['Base de escritorio', 'Cable USB'] },
  { category: 'Electrónicos', name: 'Proyector Epson PowerLite E20', description: 'Proyector multimedia de 3400 lúmenes.', codes: ['EPCC-EL-025'], parts: ['Control remoto', 'Cable HDMI', 'Cable de alimentación', 'Maletín'] },
  { category: 'Libros', name: 'Introduction to Algorithms (4ta Ed.)', description: 'Libro de algoritmos, cuarta edición.', codes: ['EPCC-LIB-001', 'EPCC-LIB-002', 'EPCC-LIB-003'], parts: [] },
  { category: 'Libros', name: 'Clean Code — Robert C. Martin', description: 'Libro en inglés sobre buenas prácticas de programación.', codes: ['EPCC-LIB-004', 'EPCC-LIB-005'], parts: [] },
  { category: 'Libros', name: 'Competitive Programming 4 — Vol. 1', description: 'Libro de programación competitiva, volumen 1.', codes: ['EPCC-LIB-006', 'EPCC-LIB-007'], parts: [] },
  { category: 'Libros', name: 'Discrete Mathematics and Its Applications — Kenneth Rosen', description: 'Libro de matemática discreta.', codes: ['EPCC-LIB-008', 'EPCC-LIB-009'], parts: [] },
  { category: 'Deportes', name: 'Set de tenis de mesa', description: 'Conjunto de implementos para tenis de mesa.', codes: ['EPCC-DEP-001', 'EPCC-DEP-002'], parts: ['Raqueta 1', 'Raqueta 2', 'Malla portátil', 'Pelota 1', 'Pelota 2', 'Pelota 3'] },
  { category: 'Deportes', name: 'Tablero de ajedrez', description: 'Set de ajedrez con tablero enrollable y reloj digital.', codes: ['EPCC-DEP-003', 'EPCC-DEP-004'], parts: ['Tablero', 'Conjunto de 16 piezas blancas', 'Conjunto de 16 piezas negras', 'Reloj digital', 'Pila AA 1', 'Pila AA 2'] },
  { category: 'Deportes', name: 'Balón de fútbol', description: 'Balón para la práctica de fútbol.', codes: ['EPCC-DEP-005', 'EPCC-DEP-006', 'EPCC-DEP-007'], parts: [] },
  { category: 'Deportes', name: 'Balón de voleibol', description: 'Balón para la práctica de voleibol.', codes: ['EPCC-DEP-008', 'EPCC-DEP-009'], parts: [] },
  { category: 'Deportes', name: 'Balón de básquetbol', description: 'Balón para la práctica de básquetbol.', codes: ['EPCC-DEP-010', 'EPCC-DEP-011'], parts: [] },
] as const;

export function validateInventory() {
  const codes = INVENTORY.flatMap((r) => r.codes);
  const names = INVENTORY.map((r) => `${r.category}:${r.name}`);
  const parts = INVENTORY.reduce((sum, r) => sum + r.parts.length, 0);
  if (INVENTORY.length !== 23 || codes.length !== 45 || parts !== 46 ||
    new Set(codes).size !== codes.length || new Set(names).size !== names.length ||
    INVENTORY.some((r) => new Set(r.parts.map((p) => p.normalize('NFKC').trim().toLowerCase())).size !== r.parts.length))
    throw new Error('Inventario declarativo incompatible con los conteos oficiales.');
  return { resources: 23, copies: 45, parts: 46, resourcesWithParts: INVENTORY.filter((r) => r.parts.length > 0).length };
}
