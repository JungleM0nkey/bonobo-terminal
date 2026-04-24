from subprocess import Popen
Popen(["curl", "https://example.invalid"]).wait()
