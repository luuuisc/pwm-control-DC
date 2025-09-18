/*
  Perfil 3º grado (cúbico) a lazo abierto -> PWM (sin encoder, sin PID)
  L298N canal A: ENA (PWM D5), IN1 (D7), IN2 (D8)
  Motor DC 12V con fuente externa y GND común

  Serial 115200 — Comandos:
    TF:<1..100>   // cuantizado a pasos de 0.5 s
    START
    STOP

  Telemetría (50 Hz):
    T:<t>,QV:<qv_norm>,PWM:<pwm>
    QV = (6τ - 6τ²)/1.5  con τ = t/tf  → pico en t=tf/2
*/

const int pwmPin = 5;  // ENA
const int in1    = 7;  // IN1
const int in2    = 8;  // IN2

float tf = 10.0f;          // 1..100 s
bool  running = false;
float t_elapsed = 0.0f;

unsigned long lastLoopMicros = 0;
const unsigned long loopIntervalMicros = 20000UL; // ~50 Hz

inline float clampf(float v, float lo, float hi){ return v<lo?lo:(v>hi?hi:v); }
inline float quant05(float v){ return roundf(v*2.0f)/2.0f; } // resolución 0.5 s

// Cúbico normalizado y su derivada (en función de τ)
float S3(float tau){ return 3.0f*tau*tau - 2.0f*tau*tau*tau; }     // 0..1 (no usado aquí)
float S3d(float tau){ return 6.0f*tau - 6.0f*tau*tau; }            // pico 1.5 en τ=0.5

void motorFwdPWM(int pwm){
  if (pwm < 0) pwm = 0; if (pwm > 255) pwm = 255;
  digitalWrite(in1, HIGH); digitalWrite(in2, LOW); analogWrite(pwmPin, pwm);
}
void motorStop(){ analogWrite(pwmPin,0); digitalWrite(in1,LOW); digitalWrite(in2,LOW); }

void processSerial(){
  while (Serial.available()){
    String line = Serial.readStringUntil('\n'); line.trim();
    if (!line.length()) continue;

    if (line.startsWith("TF:")){
      float v = line.substring(3).toFloat();
      v = quant05(clampf(v, 1.0f, 100.0f));   // 1..100 y pasos de 0.5 s
      tf = v;
      Serial.print("NEW_TF:"); Serial.println(tf,1);
    } else if (line == "START"){
      t_elapsed = 0.0f; running = true; lastLoopMicros = micros();
      Serial.println("RUNNING");
    } else if (line == "STOP"){
      running = false; motorStop(); Serial.println("STOPPED");
    } else {
      Serial.print("UNK:"); Serial.println(line);
    }
  }
}

void setup(){
  Serial.begin(115200);
  pinMode(pwmPin,OUTPUT); pinMode(in1,OUTPUT); pinMode(in2,OUTPUT);
  motorStop(); delay(100);
  lastLoopMicros = micros();
  Serial.println("READY_CUBIC_NO_CONTROL");
  Serial.print("TF:"); Serial.println(tf,1);
}

void loop(){
  processSerial();

  unsigned long now = micros();
  if (now - lastLoopMicros < loopIntervalMicros) return;
  float dt = (now - lastLoopMicros)/1e6f; lastLoopMicros = now;

  if (!running){ motorStop(); return; }

  t_elapsed += dt; if (t_elapsed > tf) t_elapsed = tf;

  float tau = t_elapsed / tf;          // 0..1
  float qv_shape = S3d(tau);           // 0..1.5
  float qv_norm  = clampf(qv_shape / 1.5f, 0.0f, 1.0f);
  int pwm = (int)(qv_norm * 255.0f);

  motorFwdPWM(pwm);

  Serial.print("T:");   Serial.print(t_elapsed,3);
  Serial.print(",QV:"); Serial.print(qv_norm,3);
  Serial.print(",PWM:"); Serial.println(pwm);

  if (t_elapsed >= tf){
    running = false; motorStop(); Serial.println("DONE");
  }
}
