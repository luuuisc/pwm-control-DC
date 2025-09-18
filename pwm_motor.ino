/*
  Perfil 5º grado (quintic) a lazo abierto -> PWM (sin encoder, sin PID)
  L298N canal A: ENA (PWM D5), IN1 (D7), IN2 (D8)
  Motor DC 12V con fuente externa y GND común con Arduino

  Serial 115200 — Comandos:
    TF:<1..100>   // tiempo final en segundos (se cuantiza a pasos de 0.5 s)
    START         // inicia el perfil desde t=0
    STOP          // detiene y pone PWM=0

  Telemetría (50 Hz mientras corre) — mínima:
    T:<t>,QV:<qv_norm>,PWM:<pwm>
    - QV es la velocidad deseada normalizada (pico en t = TF/2)
    - PWM es 0..255 proporcional a QV
*/

const int pwmPin = 5;  // ENA
const int in1    = 7;  // IN1
const int in2    = 8;  // IN2

float tf = 10.0f;      // s (rango 1..100, resolución 0.5 s)
bool  running = false;
float t_elapsed = 0.0f;

unsigned long lastLoopMicros = 0;
const unsigned long loopIntervalMicros = 20000UL; // 50 Hz

inline float clampf(float v, float lo, float hi){ return v<lo?lo:(v>hi?hi:v); }
inline float quant05(float v){ return roundf(v * 2.0f) / 2.0f; } // múltiplos de 0.5

// Perfil quintic normalizado S5(tau) y derivada S5'(tau)
float S5(float tau){
  float t2=tau*tau, t3=t2*tau, t4=t3*tau, t5=t4*tau;
  return 10.0f*t3 - 15.0f*t4 + 6.0f*t5;  // 0..1
}
float S5d(float tau){
  float t2=tau*tau, t3=t2*tau, t4=t3*tau;
  return 30.0f*t2 - 60.0f*t3 + 30.0f*t4; // pico 1.875 en tau=0.5
}

void motorFwdPWM(int pwm){
  if (pwm < 0) pwm = 0;
  if (pwm > 255) pwm = 255;
  digitalWrite(in1, HIGH);
  digitalWrite(in2, LOW);
  analogWrite(pwmPin, pwm);
}
void motorStop(){
  analogWrite(pwmPin, 0);
  digitalWrite(in1, LOW);
  digitalWrite(in2, LOW);
}

void processSerial(){
  while (Serial.available()){
    String line = Serial.readStringUntil('\n');
    line.trim();
    if (!line.length()) continue;

    if (line.startsWith("TF:")){
      float v = line.substring(3).toFloat();
      v = clampf(v, 1.0f, 100.0f);
      v = quant05(v);    // resolución 0.5 s
      tf = v;
      Serial.print("NEW_TF:"); Serial.println(tf,1);
    } else if (line == "START"){
      t_elapsed = 0.0f;
      running = true;
      lastLoopMicros = micros();
      Serial.println("RUNNING");
    } else if (line == "STOP"){
      running = false;
      motorStop();
      Serial.println("STOPPED");
    } else {
      Serial.print("UNK:"); Serial.println(line);
    }
  }
}

void setup(){
  Serial.begin(115200);
  pinMode(pwmPin, OUTPUT);
  pinMode(in1, OUTPUT);
  pinMode(in2, OUTPUT);
  motorStop();
  delay(100);
  lastLoopMicros = micros();
  Serial.println("READY_NO_CONTROL");
  Serial.print("TF:"); Serial.println(tf,1);
}

void loop(){
  processSerial();

  unsigned long now = micros();
  if (now - lastLoopMicros < loopIntervalMicros) return;
  float dt = (now - lastLoopMicros) / 1e6f;
  lastLoopMicros = now;

  if (!running){
    motorStop();
    // Telemetría en reposo no esencial; se omite por limpieza
    return;
  }

  t_elapsed += dt;
  if (t_elapsed > tf) t_elapsed = tf;

  float tau = t_elapsed / tf;       // 0..1
  float qv_raw  = S5d(tau);         // pico 1.875
  float qv_norm = clampf(qv_raw / 1.875f, 0.0f, 1.0f); // normalizada (pico=1)
  int pwm = (int)(qv_norm * 255.0f);

  motorFwdPWM(pwm);

  // Telemetría mínima
  Serial.print("T:");   Serial.print(t_elapsed,3);
  Serial.print(",QV:"); Serial.print(qv_norm,3);
  Serial.print(",PWM:"); Serial.println(pwm);

  if (t_elapsed >= tf){
    running = false;
    motorStop();
    Serial.println("DONE");
  }
}
